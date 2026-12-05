import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, symlinkSync, lstatSync, chmodSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "../src/core/version.mjs";
import { STATUS_LINE, buildCommand, commandExecutable, isOwnStatusLine, splitCommand } from "../src/core/status-line.mjs";

const BIN = fileURLToPath(new URL("../bin/claude-code-bar.mjs", import.meta.url));
const PKG = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const G = "\x1b[32m";
const R = "\x1b[0m";

// Isolated HOME with a fresh update-check cache, so nothing touches the network
function makeHome(t) {
  const home = mkdtempSync(join(tmpdir(), "ccb-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, ".claude"));
  mkdirSync(join(home, ".cache", "claude-code-bar"), { recursive: true });
  writeFileSync(
    join(home, ".cache", "claude-code-bar", "update-check.json"),
    JSON.stringify({ latest: PKG.version, checkedAt: Date.now() }),
  );
  return home;
}

function run(home, args, input = "", extraEnv = {}) {
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  delete env.COLUMNS;
  Object.assign(env, extraEnv);
  return spawnSync(process.execPath, [BIN, ...args], { input, env, encoding: "utf8", timeout: 10_000 });
}

test("compareVersions follows semver precedence", () => {
  assert.ok(compareVersions("0.0.6", "0.0.5") > 0);
  assert.ok(compareVersions("0.0.4", "0.0.5") < 0);
  assert.equal(compareVersions("0.0.5", "0.0.5"), 0);
  assert.ok(compareVersions("1.0.0-beta.2", "1.0.0") < 0);
  assert.ok(compareVersions("1.0.0-beta.10", "1.0.0-beta.2") > 0);
  assert.ok(compareVersions("1.0.0-alpha", "1.0.0-alpha.1") < 0);
  assert.equal(compareVersions("junk", "0.0.1"), null);
});

test("isOwnStatusLine", () => {
  assert.ok(isOwnStatusLine({ command: "claude-code-bar" }));
  assert.ok(isOwnStatusLine({ command: "/usr/local/bin/claude-code-bar" }));
  assert.ok(isOwnStatusLine({ command: "node /opt/ccb/bin/claude-code-bar.mjs" }));
  assert.ok(!isOwnStatusLine({ command: "ccusage statusline" }));
  assert.ok(!isOwnStatusLine({ command: "claude-code-bar-fork" }));
  assert.ok(!isOwnStatusLine(null));
});

test("isOwnStatusLine and splitCommand know package runners", () => {
  const commands = [
    ["npx claude-code-bar@latest --theme=ocean", "npx claude-code-bar@latest"],
    ["npx -y claude-code-bar@1.0.0 --theme=ocean", "npx -y claude-code-bar@1.0.0"],
    ["npx -p claude-code-bar@^1 claude-code-bar --theme=ocean", "npx -p claude-code-bar@^1 claude-code-bar"],
    ["bunx claude-code-bar --theme=ocean", "bunx claude-code-bar"],
    ["bunx --bun claude-code-bar@latest --theme=ocean", "bunx --bun claude-code-bar@latest"],
    ["pnpm dlx claude-code-bar@latest --theme=ocean", "pnpm dlx claude-code-bar@latest"],
    ["pnpx claude-code-bar@1.0.0 --theme=ocean", "pnpx claude-code-bar@1.0.0"],
    ["pnpm exec claude-code-bar --theme=ocean", "pnpm exec claude-code-bar"],
    ["yarn dlx claude-code-bar@latest --theme=ocean", "yarn dlx claude-code-bar@latest"],
    ["yarn dlx -q claude-code-bar@1.0.0 --theme=ocean", "yarn dlx -q claude-code-bar@1.0.0"],
    ["yarn dlx -p claude-code-bar@^1 claude-code-bar --theme=ocean", "yarn dlx -p claude-code-bar@^1 claude-code-bar"],
    ["yarn claude-code-bar --theme=ocean", "yarn claude-code-bar"],
    ["yarn exec claude-code-bar --theme=ocean", "yarn exec claude-code-bar"],
  ];
  for (const [command, binary] of commands) {
    assert.ok(isOwnStatusLine({ command }), command);
    assert.deepEqual(splitCommand(command), { binary, args: ["--theme=ocean"], suffix: "" }, command);
  }
  assert.ok(!isOwnStatusLine({ command: "npx claude-code-bar-fork@latest" }));
  assert.ok(!isOwnStatusLine({ command: "pnpm dlx other-bar@latest" }));
});

test("render prints the full status bar from stdin", (t) => {
  const home = makeHome(t);
  const cwd = mkdtempSync(join(tmpdir(), "ccb-project-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const nineDaysFiveHours = Math.floor(Date.now() / 1000) + (9 * 24 + 5.5) * 3600;
  const input = JSON.stringify({
    model: { display_name: "Opus 5.5" },
    context_window: { used_percentage: 30 },
    workspace: { current_dir: cwd },
    cost: { total_duration_ms: 134_000 },
    rate_limits: {
      five_hour: { used_percentage: 48 },
      seven_day: { used_percentage: 21, resets_at: nineDaysFiveHours },
      extra_usage: { is_enabled: true, used_credits: 1560, monthly_limit: 8500, utilization: 18.35, currency: "EUR" },
    },
  });

  const result = run(home, [], input);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, [
    `🤖 Opus 5.5 │ 🧠 ${G}30%${R} │ ⏱️ 2m14s │ ${basename(cwd)}`,
    `⏱️ 5h  ${G}▓▓▓▓▓░░░░░ 48%${R}  resets ?`,
    `📅 7d  ${G}▓▓░░░░░░░░ 21%${R}  resets 9d5h`,
    `💰 Extra  ${G}▓▓░░░░░░░░ 18%${R}  €15.60 / €85`,
    "",
  ].join("\n"));
});

test("render prints nothing for empty or invalid stdin", (t) => {
  const home = makeHome(t);
  for (const input of ["", "not json", "[1,2]"]) {
    const result = run(home, [], input);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "");
  }
});

test("install backs up a foreign statusLine and uninstall restores it", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const foreign = { type: "command", command: "ccusage statusline" };
  writeFileSync(settingsPath, JSON.stringify({ model: "opus", statusLine: foreign }));
  const readSettings = () => JSON.parse(readFileSync(settingsPath, "utf8"));

  assert.equal(run(home, ["--install"]).status, 0);
  assert.deepEqual(readSettings().statusLine, STATUS_LINE);
  assert.equal(readSettings().statusLine.refreshInterval, 60); // a new install refreshes the bar every minute while idle
  assert.equal(readSettings().model, "opus");

  // Reinstalling must not overwrite the backup with our own statusLine
  assert.equal(run(home, ["--install"]).status, 0);

  assert.equal(run(home, ["--uninstall"]).status, 0);
  assert.deepEqual(readSettings(), { model: "opus", statusLine: foreign });
  assert.ok(!existsSync(join(home, ".claude", "claude-code-bar.statusline-backup.json")));
});

test("uninstall leaves a foreign statusLine untouched", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const original = JSON.stringify({ statusLine: { type: "command", command: "ccusage statusline" } });
  writeFileSync(settingsPath, original);

  assert.equal(run(home, ["--uninstall"]).status, 0);
  assert.equal(readFileSync(settingsPath, "utf8"), original);
});

test("uninstall removes our statusLine when there is no backup", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  writeFileSync(settingsPath, JSON.stringify({ model: "opus" }));

  assert.equal(run(home, ["--install"]).status, 0);
  assert.equal(run(home, ["--uninstall"]).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")), { model: "opus" });
});

test("--help and -h print usage", (t) => {
  const home = makeHome(t);
  for (const flag of ["--help", "-h"]) {
    const result = run(home, [flag]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /^\n █▀▀ █   ▄▀█/); // a blank line above the logo
    assert.match(result.stdout, new RegExp(`█▀▄  ${PKG.version.replace(/\./g, "\\.")}\\n`));
    assert.doesNotMatch(result.stdout, /\x1b/); // not a terminal, so no color
    assert.match(result.stdout, /--install/);
    assert.match(result.stdout, /--uninstall/);
  }
});

test("--install rejects unknown or invalid options", (t) => {
  const home = makeHome(t);
  for (const [arg, message] of [["--instal", /^Unknown option: --instal\n/], ["--theme=neon", /^--theme: unknown value "neon"/]]) {
    const result = run(home, ["--install", arg]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.match(result.stderr, /Usage:/);
  }
  assert.ok(!existsSync(join(home, ".claude", "settings.json")));
});

test("display options are refused outside --install and the status bar", (t) => {
  const home = makeHome(t);
  const result = run(home, ["--uninstall", "--theme=ocean"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /only work with --install/);
});

test("--install writes display options into the command and reinstall keeps them", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const command = () => JSON.parse(readFileSync(settingsPath, "utf8")).statusLine.command;

  assert.equal(run(home, ["--install", "--hide=dir", "--theme=ocean"]).status, 0);
  assert.equal(command(), "claude-code-bar --theme=ocean --hide=dir");

  assert.equal(run(home, ["--install"]).status, 0);
  assert.equal(command(), "claude-code-bar --theme=ocean --hide=dir");
});

test("--config refuses to run without a terminal", (t) => {
  const home = makeHome(t);
  const result = run(home, ["--config"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /needs an interactive terminal/);
});

test("render applies display flags and skips bad ones", (t) => {
  const home = makeHome(t);
  const input = JSON.stringify({
    model: { display_name: "Opus 5.5" },
    context_window: { used_percentage: 30 },
    workspace: { current_dir: "/tmp/demo" },
    rate_limits: { five_hour: { used_percentage: 48 } },
  });
  const result = run(home, ["--layout=compact", "--hide=duration,dir", "--no-color", "--bar=bogus"], input);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "🤖 Opus 5.5 │ 🧠 30% │ 5h 48%\n");
});

test("render keeps the git branch when the status is too big for the buffer", (t) => {
  const home = makeHome(t);
  const cwd = mkdtempSync(join(tmpdir(), "ccb-repo-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd });
  // Over 64 KB of `git status --porcelain` output
  for (let i = 0; i < 2000; i++) writeFileSync(join(cwd, `untracked-file-with-a-long-name-${i}.txt`), "");

  const input = JSON.stringify({ workspace: { current_dir: cwd } });
  const result = run(home, ["--hide=model,context,duration,dir,update,5h,7d,sonnet,extra", "--no-color"], input);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "main*\n");
});

test("commands report unexpected errors instead of exiting silently", { skip: process.getuid?.() === 0 && "root can read any file" }, (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  writeFileSync(settingsPath, "{}");
  chmodSync(settingsPath, 0o000);

  for (const flag of ["--install", "--uninstall"]) {
    const result = run(home, [flag]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^❌ Error: EACCES/);
  }
});

test("install writes through a symlinked settings.json", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const dotfile = join(home, "dotfiles-settings.json");
  writeFileSync(dotfile, JSON.stringify({ model: "opus" }));
  symlinkSync(dotfile, settingsPath);

  assert.equal(run(home, ["--install"]).status, 0);
  assert.ok(lstatSync(settingsPath).isSymbolicLink());
  assert.equal(JSON.parse(readFileSync(dotfile, "utf8")).statusLine.command, "claude-code-bar");

  assert.equal(run(home, ["--uninstall"]).status, 0);
  assert.ok(lstatSync(settingsPath).isSymbolicLink());
  assert.deepEqual(JSON.parse(readFileSync(dotfile, "utf8")), { model: "opus" });
});

test("install keeps a package runner command and uninstall removes it", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const command = () => JSON.parse(readFileSync(settingsPath, "utf8")).statusLine?.command;
  writeFileSync(settingsPath, JSON.stringify({ statusLine: { type: "command", command: "pnpm dlx claude-code-bar@latest --hide=dir" } }));

  const installed = run(home, ["--install", "--theme=ocean"]);
  assert.equal(installed.status, 0);
  assert.equal(command(), "pnpm dlx claude-code-bar@latest --theme=ocean");
  assert.match(installed.stderr, /runs claude-code-bar through pnpm, which resolves the package on every refresh/);
  assert.ok(!existsSync(join(home, ".claude", "claude-code-bar.statusline-backup.json")));

  const result = run(home, ["--uninstall"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /uninstalled/);
  assert.equal(command(), undefined);
});

test("splitCommand keeps quoted paths and shell syntax", () => {
  const cases = [
    ['"/Users/John Doe/bin/claude-code-bar" --theme=ocean', '"/Users/John Doe/bin/claude-code-bar"', ["--theme=ocean"], ""],
    ["'/Users/John Doe/bin/claude-code-bar' --theme=ocean", "'/Users/John Doe/bin/claude-code-bar'", ["--theme=ocean"], ""],
    ["/Users/John\\ Doe/bin/claude-code-bar --theme=ocean", "/Users/John\\ Doe/bin/claude-code-bar", ["--theme=ocean"], ""],
    ["node \"/opt/my tools/bin/claude-code-bar.mjs\" --hide=\"dir,git\"", 'node "/opt/my tools/bin/claude-code-bar.mjs"', ["--hide=dir,git"], ""],
    ["claude-code-bar --theme=ocean 2>/dev/null", "claude-code-bar", ["--theme=ocean"], "2>/dev/null"],
    ["claude-code-bar --theme=ocean 2> /dev/null | head -3", "claude-code-bar", ["--theme=ocean"], "2> /dev/null | head -3"],
    ["NO_COLOR=1 claude-code-bar --hide=dir", "NO_COLOR=1 claude-code-bar", ["--hide=dir"], ""],
    ["C:\\Users\\me\\AppData\\Roaming\\npm\\claude-code-bar --theme=ocean", "C:\\Users\\me\\AppData\\Roaming\\npm\\claude-code-bar", ["--theme=ocean"], ""],
  ];
  for (const [command, binary, args, suffix] of cases) {
    assert.ok(isOwnStatusLine({ command }), command);
    assert.deepEqual(splitCommand(command), { binary, args, suffix }, command);
  }
  // claude-code-bar only after a pipe is someone else's command
  assert.ok(!isOwnStatusLine({ command: "ccusage statusline 2>&1 | grep claude-code-bar" }));
  assert.equal(buildCommand('"/a b/claude-code-bar"', ["--theme=ocean"], "2>/dev/null"), '"/a b/claude-code-bar" --theme=ocean 2>/dev/null');
  assert.equal(buildCommand("claude-code-bar", []), "claude-code-bar");
});

test("commandExecutable finds the program the shell will run", () => {
  assert.equal(commandExecutable("claude-code-bar --theme=ocean"), "claude-code-bar");
  assert.equal(commandExecutable("NO_COLOR=1 npx -y claude-code-bar@latest"), "npx");
  assert.equal(commandExecutable('"/Users/John Doe/bin/claude-code-bar" --hide=dir'), "/Users/John Doe/bin/claude-code-bar");
  assert.equal(commandExecutable(""), null);
});

// An executable file, for tests that need a program to exist (or to be on PATH)
function makeProgram(dir, name) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, "#!/bin/sh\n", { mode: 0o755 });
  return path;
}

test("install keeps a quoted program path and a shell suffix", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const program = makeProgram(join(home, "my tools"), "claude-code-bar");
  writeFileSync(settingsPath, JSON.stringify({ statusLine: { type: "command", command: `"${program}" --hide=dir 2>/dev/null` } }));

  const result = run(home, ["--install", "--theme=ocean"], "", { PATH: dirname(process.execPath) });
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(readFileSync(settingsPath, "utf8")).statusLine.command, `"${program}" --theme=ocean 2>/dev/null`);
  assert.doesNotMatch(result.stderr, /not found/);
});

test("install warns only when the program can't be found", (t) => {
  const home = makeHome(t);
  const emptyDir = join(home, "empty-bin");
  mkdirSync(emptyDir);

  const missing = run(home, ["--install"], "", { PATH: emptyDir });
  assert.equal(missing.status, 0);
  assert.match(missing.stderr, /'claude-code-bar' is not found on your PATH/);
  assert.match(missing.stderr, /npm prefix -g/);

  const binDir = join(home, "bin");
  makeProgram(binDir, "claude-code-bar");
  const found = run(home, ["--install"], "", { PATH: binDir });
  assert.equal(found.status, 0);
  assert.doesNotMatch(found.stderr, /not found/);

  // Run through node: node has to be found, not claude-code-bar
  const settingsPath = join(home, ".claude", "settings.json");
  writeFileSync(settingsPath, JSON.stringify({ statusLine: { type: "command", command: "node /opt/ccb/bin/claude-code-bar.mjs" } }));
  const viaNode = run(home, ["--install"], "", { PATH: dirname(process.execPath) });
  assert.equal(viaNode.status, 0);
  assert.doesNotMatch(viaNode.stderr, /not found/);

  writeFileSync(settingsPath, JSON.stringify({ statusLine: { type: "command", command: "pnpm dlx claude-code-bar@latest" } }));
  const noPnpm = run(home, ["--install"], "", { PATH: emptyDir });
  assert.match(noPnpm.stderr, /'pnpm' is not found on your PATH/);
  assert.doesNotMatch(noPnpm.stderr, /npm prefix -g/);
});

test("the update check never writes through a symlink in the cache", (t) => {
  const home = makeHome(t);
  const cacheFile = join(home, ".cache", "claude-code-bar", "update-check.json");
  const target = join(home, "elsewhere.json");
  writeFileSync(target, "{}");
  rmSync(cacheFile);
  symlinkSync(target, cacheFile);

  const input = JSON.stringify({ workspace: { current_dir: home } });
  assert.equal(run(home, ["--hide=git,5h,7d,sonnet,extra"], input).status, 0);
  assert.equal(readFileSync(target, "utf8"), "{}");
});

test("render strips escape codes from the model and folder names", (t) => {
  const home = makeHome(t);
  const input = JSON.stringify({
    model: { display_name: "Op\x1b[31mus\x07 5.5" },
    workspace: { current_dir: "/tmp/evil\x1b]0;pwned\x07-dir" },
  });
  const result = run(home, ["--hide=context,duration,git,update,5h,7d,sonnet,extra", "--no-color"], input);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "🤖 Opus 5.5 │ evil-dir\n");
});

test("the usage cache is dropped when the login changes", (t) => {
  const home = makeHome(t);
  const cacheFile = join(home, ".cache", "claude-code-bar", "usage-cache.json");
  // No usable token anywhere: a too-short env token, and no `security` or `secret-tool` on PATH.
  // So a cache miss reads no real credentials and makes no network call.
  const as = (token) => ({ CLAUDE_CODE_OAUTH_TOKEN: token, PATH: join(home, "empty-bin") });
  const input = JSON.stringify({ workspace: { current_dir: home } });
  const args = ["--hide=model,context,duration,dir,git,update,7d,sonnet,extra", "--no-color"];

  // The first run caches a failure, stamped with this login's fingerprint
  assert.equal(run(home, args, input, as("acct-a")).stdout, "");
  const cache = JSON.parse(readFileSync(cacheFile, "utf8"));
  assert.equal(cache.data, null);
  assert.equal(typeof cache.fingerprint, "string");

  // Put usage data in that cache entry: the same login sees it
  cache.data = { fiveHour: { percentage: 48, resetsAt: null } };
  writeFileSync(cacheFile, JSON.stringify(cache));
  assert.equal(run(home, args, input, as("acct-a")).stdout, "⏱️ 5h  ▓▓▓▓▓░░░░░ 48%  resets ?\n");

  // Another login doesn't
  assert.equal(run(home, args, input, as("acct-b")).stdout, "");
});

test("install keeps the layout and permissions of settings.json", { skip: process.platform === "win32" }, (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const statusLine = STATUS_LINE;
  const cases = [
    ['{\n\t"model": "opus"\n}\n', 0o644, `${JSON.stringify({ model: "opus", statusLine }, null, "\t")}\n`],
    ['{\n    "model": "opus"\n}', 0o640, `${JSON.stringify({ model: "opus", statusLine }, null, 4)}`],
    ['{"model":"opus"}\n', 0o600, `${JSON.stringify({ model: "opus", statusLine })}\n`],
  ];
  for (const [original, mode, expected] of cases) {
    writeFileSync(settingsPath, original);
    chmodSync(settingsPath, mode);
    assert.equal(run(home, ["--install"]).status, 0);
    assert.equal(readFileSync(settingsPath, "utf8"), expected);
    assert.equal(statSync(settingsPath).mode & 0o777, mode);
  }
});

/* ---------- --config, driven through stand-in terminal streams ---------- */

const CONFIGURE = new URL("../src/commands/configure.mjs", import.meta.url).href;
const DOWN = "\x1b[B";
const ENTER_SCREEN = "\x1b[?1049h";
const LEAVE_SCREEN = "\x1b[?1049l";

// Runs --config with streams that act as a terminal, then types `keys` one by one.
// The menu draws to stderr; what --config prints after closing goes to stdout.
function configScript(keys) {
  return `
    import { PassThrough } from "node:stream";
    import { configure } from ${JSON.stringify(CONFIGURE)};
    const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() { return this; } });
    const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 100, rows: 40 });
    stdout.pipe(process.stderr);
    setInterval(() => {}, 60_000); // stay alive until the menu exits
    await configure({ stdin, stdout });
    for (const key of ${JSON.stringify(keys)}) {
      await new Promise((resolve) => setTimeout(resolve, 30));
      stdin.write(key);
    }
  `;
}

function runConfig(home, keys) {
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  return spawnSync(process.execPath, ["--input-type=module", "-e", configScript(keys)], { env, encoding: "utf8", timeout: 10_000 });
}

// The terminal is back to normal: the alternate screen was left after it was entered
const restored = (screen) => screen.includes(ENTER_SCREEN) && screen.lastIndexOf(LEAVE_SCREEN) > screen.lastIndexOf(ENTER_SCREEN);

test("--config saves the options chosen in the menu", (t) => {
  const home = makeHome(t);
  const result = runConfig(home, [...Array(9).fill(DOWN), " ", "\r"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /✅ Saved to ~\/\.claude\/settings\.json\n\n {3}claude-code-bar --hide=dir\n/);
  assert.match(result.stderr, /Directory/); // the menu was drawn
  assert.ok(restored(result.stderr));
  const settings = JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8"));
  assert.equal(settings.statusLine.command, "claude-code-bar --hide=dir");
});

test("--config keeps the program and shell suffix of the current command", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const command = `"${join(home, "my tools", "claude-code-bar")}" --theme=ocean 2>/dev/null`;
  const statusLine = { type: "command", command, padding: 1, refreshInterval: 5 };
  writeFileSync(settingsPath, JSON.stringify({ statusLine }));

  assert.equal(runConfig(home, ["\r"]).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")).statusLine, statusLine);
});

test("--config saves nothing on Ctrl+C and names flags it ignored", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const original = JSON.stringify({ statusLine: { type: "command", command: "claude-code-bar --bogus" } });
  writeFileSync(settingsPath, original);

  const result = runConfig(home, [DOWN, " ", "\x03"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Cancelled\. Nothing was saved\./);
  assert.match(result.stderr, /Ignored in your current command: Unknown option: --bogus/);
  assert.ok(restored(result.stderr));
  assert.equal(readFileSync(settingsPath, "utf8"), original);
});

test("--config stops with an unusable settings.json", (t) => {
  const home = makeHome(t);
  writeFileSync(join(home, ".claude", "settings.json"), "{ not json");
  const result = runConfig(home, []);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /❌ Error: ~\/\.claude\/settings\.json contains invalid JSON/);
  assert.ok(!result.stderr.includes(ENTER_SCREEN));
});

for (const [signal, code] of [["SIGTERM", 143], ["SIGHUP", 129]]) {
  test(`--config restores the terminal on ${signal}`, { skip: process.platform === "win32" && "no POSIX signals" }, async (t) => {
    const home = makeHome(t);
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    const child = spawn(process.execPath, ["--input-type=module", "-e", configScript([])], { env });
    let screen = "";
    child.stderr.setEncoding("utf8");
    // "close", not "exit": by then everything written to stderr has been read
    const exited = new Promise((resolve) => child.on("close", (status) => resolve(status)));
    await new Promise((resolve) => child.stderr.on("data", (chunk) => {
      screen += chunk;
      if (screen.includes(ENTER_SCREEN)) resolve();
    }));
    child.kill(signal);
    assert.equal(await exited, code);
    assert.ok(restored(screen));
  });
}

test("install keeps padding and refreshInterval on our own statusLine", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const statusLine = () => JSON.parse(readFileSync(settingsPath, "utf8")).statusLine;
  writeFileSync(settingsPath, JSON.stringify({ statusLine: { type: "command", command: "claude-code-bar --hide=dir", padding: 1, refreshInterval: 5 } }));

  assert.equal(run(home, ["--install", "--theme=ocean"]).status, 0);
  assert.deepEqual(statusLine(), { type: "command", command: "claude-code-bar --theme=ocean", padding: 1, refreshInterval: 5 });

  assert.equal(run(home, ["--install"]).status, 0);
  assert.deepEqual(statusLine(), { type: "command", command: "claude-code-bar --theme=ocean", padding: 1, refreshInterval: 5 });

  // A refreshInterval the user removed is not put back
  writeFileSync(settingsPath, JSON.stringify({ statusLine: { type: "command", command: "claude-code-bar" } }));
  assert.equal(run(home, ["--install", "--no-emoji"]).status, 0);
  assert.deepEqual(statusLine(), { type: "command", command: "claude-code-bar --no-emoji" });
});

test("render fills the windows Claude Code did not send from the cached usage", (t) => {
  const home = makeHome(t);
  const cacheFile = join(home, ".cache", "claude-code-bar", "usage-cache.json");
  // A too-short token, so a cache miss reads no real credentials and makes no network call
  const env = { CLAUDE_CODE_OAUTH_TOKEN: "acct-a", PATH: join(home, "empty-bin") };
  const stdin = JSON.stringify({ workspace: { current_dir: home }, rate_limits: { five_hour: { used_percentage: 48 } } });
  const args = ["--hide=model,context,duration,dir,git,update", "--no-color"];

  // The first run caches a failure stamped with this login's fingerprint; only the 5h row shows
  assert.equal(run(home, args, stdin, env).stdout, "⏱️ 5h  ▓▓▓▓▓░░░░░ 48%  resets ?\n");

  // What the usage API would have answered, in that cache entry
  const cache = JSON.parse(readFileSync(cacheFile, "utf8"));
  cache.data = {
    fiveHour: { percentage: 99, resetsAt: null },
    sevenDay: { percentage: 21, resetsAt: null },
    sevenDaySonnet: { percentage: 5, resetsAt: null },
    extraUsage: { percentage: 18.35, usedCredits: 1560, monthlyLimit: 8500, currency: "EUR" },
  };
  writeFileSync(cacheFile, JSON.stringify(cache));

  // 5h stays what Claude Code sent; the other three come from the API
  assert.equal(run(home, args, stdin, env).stdout, [
    "⏱️ 5h  ▓▓▓▓▓░░░░░ 48%  resets ?",
    "📅 7d  ▓▓░░░░░░░░ 21%  resets ?",
    "📜 S  ▓░░░░░░░░░ 5%  resets ?",
    "💰 Extra  ▓▓░░░░░░░░ 18%  €15.60 / €85",
    "",
  ].join("\n"));
});

test("render shows a dash while the context size is unknown", (t) => {
  const home = makeHome(t);
  const args = ["--hide=duration,dir,git,update,5h,7d,sonnet,extra", "--no-color"];
  // null early in a session, or no context_window at all
  for (const input of ['{"model":{"display_name":"Opus"},"context_window":{"used_percentage":null}}', '{"model":{"display_name":"Opus"}}']) {
    assert.equal(run(home, args, input).stdout, "🤖 Opus │ 🧠 –\n");
  }
  assert.equal(run(home, args, '{"model":{"display_name":"Opus"},"context_window":{"used_percentage":0}}').stdout, "🤖 Opus │ 🧠 0%\n");
});

test("parseStatus reads branch, upstream distance and changes", async () => {
  const { parseStatus } = await import("../src/io/git.mjs");
  assert.deepEqual(parseStatus("# branch.oid abc1234def\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -1\n"),
    { branch: "main", dirty: false, ahead: 2, behind: 1 });
  assert.deepEqual(parseStatus("# branch.oid abc1234def\n# branch.head (detached)\n1 .M N... 100644 100644 100644 a b f.txt\n"),
    { branch: "abc1234", dirty: true, ahead: 0, behind: 0 });
  assert.deepEqual(parseStatus("# branch.oid (initial)\n# branch.head main\n? new.txt\n"), { branch: "main", dirty: true, ahead: 0, behind: 0 });
  assert.equal(parseStatus(""), null);
});

test("render shows commits ahead of the upstream", (t) => {
  const home = makeHome(t);
  const root = mkdtempSync(join(tmpdir(), "ccb-repo-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const remote = join(root, "remote.git");
  const cwd = join(root, "work");
  const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
  git("init", "-q", "--bare", "-b", "main", remote);
  git("clone", "-q", remote, cwd);
  git("-C", cwd, "commit", "-q", "--allow-empty", "-m", "one");
  git("-C", cwd, "push", "-q", "-u", "origin", "main");
  git("-C", cwd, "commit", "-q", "--allow-empty", "-m", "two");

  const input = JSON.stringify({ workspace: { current_dir: cwd } });
  const result = run(home, ["--hide=model,context,duration,dir,update,5h,7d,sonnet,extra", "--no-color"], input);
  assert.equal(result.stdout, "main ⇡1\n");
});

test("render shows cost and lines when added", (t) => {
  const home = makeHome(t);
  const input = JSON.stringify({ cost: { total_cost_usd: 0.4217, total_lines_added: 156, total_lines_removed: 23 } });
  const result = run(home, ["--hide=model,context,duration,dir,git,update,5h,7d,sonnet,extra", "--add=cost,lines", "--no-color"], input);
  assert.equal(result.stdout, "$0.42 │ +156 −23\n");
});

test("install warns about slow package runners only", (t) => {
  const home = makeHome(t);
  const settingsPath = join(home, ".claude", "settings.json");
  const install = (command) => {
    writeFileSync(settingsPath, JSON.stringify({ statusLine: { type: "command", command } }));
    return run(home, ["--install"]).stderr;
  };
  assert.match(install("npx -y claude-code-bar@latest"), /through npx/);
  assert.doesNotMatch(install("bunx claude-code-bar"), /resolves the package/);
  assert.doesNotMatch(install("claude-code-bar"), /resolves the package/);
});

test("render shows the effort level when added, without control characters", (t) => {
  const home = makeHome(t);
  const flags = ["--hide=model,context,duration,dir,git,update,5h,7d,sonnet,extra", "--add=effort", "--no-color"];
  assert.equal(run(home, flags, JSON.stringify({ effort: { level: "max" } })).stdout, "🎚️ max\n");
  assert.equal(run(home, flags, JSON.stringify({ effort: { level: "hi\x1b[31mgh" } })).stdout, "🎚️ high\n");
  assert.equal(run(home, flags, JSON.stringify({ effort: { level: 3 } })).stdout, "");
});

const NO_LIMITS = "5h,7d,sonnet,extra";
const SESSION = {
  model: { display_name: "Opus" },
  workspace: { current_dir: "/tmp/demo", git_worktree: "linked" },
  session_name: "fix-login",
  fast_mode: true,
  thinking: { enabled: true },
  output_style: { name: "explanatory" },
  vim: { mode: "NORMAL" },
  agent: { name: "reviewer" },
  worktree: { name: "my-feature" },
  cost: { total_duration_ms: 134000, total_api_duration_ms: 48000 },
  context_window: { used_percentage: 85, total_input_tokens: 120000, context_window_size: 200000 },
  pr: { number: 8, url: "https://github.com/acme/demo/pull/8", review_state: "approved" },
  prompt_cache: { warm: false, caching_observed: true, expires_at: null },
  rate_limits: { spend_limit: { used_percentage: 62.8, resets_at: 1_740_787_200, used_usd: 314.12, limit_usd: 500, period: "monthly" } },
};

test("render reads the newer session fields Claude Code sends", (t) => {
  const home = makeHome(t);
  const flags = [
    `--hide=model,context,duration,dir,git,update,${NO_LIMITS}`, "--no-color",
    "--add=fast,thinking,cache,api,worktree,pr,session,agent,style,vim",
  ];
  assert.equal(
    run(home, flags, JSON.stringify(SESSION)).stdout,
    "⚡ fast │ 💭 thinking │ 💾 cold │ 📡 48s │ 🌳 my-feature │ 🔀 #8 approved │ 💬 fix-login │ 🎭 reviewer │ 🎨 explanatory │ NORMAL\n"
      + "💳 Spend  ▓▓▓▓▓▓░░░░ 63%  $314.12 / $500\n",
  );
  const bare = { ...SESSION, worktree: undefined, fast_mode: false, thinking: { enabled: false }, output_style: { name: "default" }, vim: undefined, agent: undefined, pr: undefined, prompt_cache: undefined, session_name: undefined, rate_limits: undefined };
  assert.equal(run(home, flags, JSON.stringify(bare)).stdout, "📡 48s │ 🌳 linked\n");
});

test("render never passes control characters or a bad link from the new fields to the terminal", (t) => {
  const home = makeHome(t);
  const flags = [`--hide=model,context,duration,dir,git,update,spend,${NO_LIMITS}`, "--add=pr,session,agent"];
  const hostile = {
    session_name: "na\x1b]0;title\x07me",
    agent: { name: "re\x1b[31mviewer" },
    pr: { number: 8, url: "https://example.com/\x1b]8;;evil\x07", review_state: "approved\x1b[0m" },
  };
  assert.equal(run(home, flags, JSON.stringify(hostile)).stdout, "🔀 #8 │ 💬 name │ 🎭 reviewer\n");
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "https://exa mple.com", 42]) {
    assert.equal(run(home, flags, JSON.stringify({ pr: { number: 8, url } })).stdout, "🔀 #8\n");
  }
  assert.equal(run(home, flags, JSON.stringify({ pr: { number: "x", url: "https://example.com" } })).stdout, "");
  assert.equal(
    run(home, flags, JSON.stringify({ pr: { number: 8, url: "https://gitlab.com/acme/demo/-/merge_requests/8", kind: "mr" } })).stdout,
    "\x1b]8;;https://gitlab.com/acme/demo/-/merge_requests/8\x1b\\🔀 !8\x1b]8;;\x1b\\\n",
  );
});

test("render fits the bar to the width Claude Code gives in COLUMNS", (t) => {
  const home = makeHome(t);
  const flags = [`--hide=update,git,spend,${NO_LIMITS}`, "--no-color", "--add=session,agent"];
  const wide = run(home, flags, JSON.stringify(SESSION)).stdout;
  assert.equal(wide, "🤖 Opus │ 🧠 85% │ ⏱️ 2m14s │ demo │ 💬 fix-login │ 🎭 reviewer\n");
  assert.equal(run(home, flags, JSON.stringify(SESSION), { COLUMNS: "200" }).stdout, wide);
  assert.equal(
    run(home, flags, JSON.stringify(SESSION), { COLUMNS: "44" }).stdout,
    "🤖 Opus │ 🧠 85% │ ⏱️ 2m14s │ demo\n💬 fix-login │ 🎭 reviewer\n",
  );
  for (const junk of ["", "wide", "3", "-80"]) assert.equal(run(home, flags, JSON.stringify(SESSION), { COLUMNS: junk }).stdout, wide);
});

test("render counts context tokens against the whole window, and the percentage as Claude Code reports it", (t) => {
  const home = makeHome(t);
  const flags = [`--hide=model,duration,dir,git,update,spend,${NO_LIMITS}`, "--no-color"];
  assert.equal(run(home, flags, JSON.stringify(SESSION)).stdout, "🧠 85%\n");
  assert.equal(run(home, [...flags, "--context=both"], JSON.stringify(SESSION)).stdout, "🧠 60% (120k/200k)\n");
  assert.equal(run(home, [...flags, "--context=tokens"], JSON.stringify(SESSION)).stdout, "🧠 120k/200k\n");
});
