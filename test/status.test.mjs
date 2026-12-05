import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOptions } from "../src/core/options.mjs";
import { renderStatus } from "../src/core/status.mjs";
import { formatCountdown } from "../src/core/format-reset.mjs";
import { clip, displayWidth, wrapSegments } from "../src/core/width.mjs";

const MIN = 60000;
const ESC = /\x1b\[[0-9;]*m/g;
const plain = (s) => s.replace(ESC, "");

function data(overrides = {}) {
  const now = Date.now();
  return {
    model: "Opus 5.5",
    contextPct: 30,
    durationMs: 134000,
    dir: "demo",
    git: { branch: "main", dirty: true },
    update: null,
    limits: {
      fiveHour: { percentage: 34, resetsAt: new Date(now + 130 * MIN + 30000) },
      sevenDay: { percentage: 63, resetsAt: new Date(now + (3 * 1440 + 240) * MIN + 30000) },
      sevenDaySonnet: { percentage: 88, resetsAt: new Date(now + (5 * 1440 + 60) * MIN + 30000) },
      extraUsage: { percentage: 18.35, usedCredits: 1560, monthlyLimit: 8500, currency: "EUR" },
    },
    ...overrides,
  };
}

const render = (flags, d = data(), noColor = false) => renderStatus(d, parseOptions(flags).options, { noColor });

test("default rendering", () => {
  const { head, rows } = render([]);
  assert.equal(head, "🤖 Opus 5.5 │ 🧠 \x1b[32m30%\x1b[0m │ ⏱️ 2m14s │ demo │ main*");
  assert.equal(rows.length, 4);
  assert.ok(plain(rows[1]).startsWith("📅 7d  ▓▓▓▓▓▓░░░░ 63%  resets "));
  assert.equal(rows[2].includes("\x1b[31m▓▓▓▓▓▓▓▓▓░ 88%\x1b[0m"), true);
  assert.equal(plain(rows[3]), "💰 Extra  ▓▓░░░░░░░░ 18%  €15.60 / €85");
});

test("text labels, order, hidden segments and separator", () => {
  const { head, rows } = render(["--no-emoji", "--order=git,model", "--hide=duration,sonnet", "--separator=slash", "--no-color"]);
  assert.equal(head, "main* / Opus 5.5 / ctx 30% / demo");
  // Text labels are padded so every bar starts in the same column
  assert.deepEqual(rows.map((r) => r.slice(0, 9)), ["5h      ▓", "7d      ▓", "Extra   ▓"]);
});

test("compact layout puts limits on the first line", () => {
  const { head, rows } = render(["--layout=compact", "--no-color", "--hide=dir"]);
  assert.equal(head, "🤖 Opus 5.5 │ 🧠 30% │ ⏱️ 2m14s │ main* │ 5h 34%  7d 63%  S 88%  💰 €15.60/€85");
  assert.deepEqual(rows, []);
});

test("bar style, width, left and countdown", () => {
  const { head, rows } = render(["--bar=dots", "--bar-width=5", "--show=left", "--reset=countdown", "--no-color"]);
  assert.match(head, /🧠 70% left/);
  assert.equal(rows[0], "⏱️ 5h  ●●●○○ 66% left  in 2h10m");
  assert.equal(rows[1], "📅 7d  ●●○○○ 37% left  in 3d4h");
});

test("thresholds change the level colors", () => {
  const { head } = render(["--thresholds=20,30"]);
  assert.match(head, /\x1b\[31m30%/);
});

test("themes", () => {
  const ocean = render(["--theme=ocean"]);
  assert.match(ocean.head, /\x1b\[96mOpus 5\.5\x1b\[0m/);
  assert.match(ocean.head, /\x1b\[36m30%/);

  const hc = render(["--theme=high-contrast"]);
  assert.match(hc.rows[2], /\x1b\[1;7;31m/);

  for (const theme of ["none", "mono"]) {
    const { head, rows } = render([`--theme=${theme}`]);
    assert.doesNotMatch([head, ...rows].join(""), /\x1b\[(3|9)\d/, theme);
  }
});

test("noColor removes every color", () => {
  const { head, rows } = render(["--theme=ocean"], data(), true);
  assert.doesNotMatch([head, ...rows].join(""), /\x1b/);
});

test("missing segments and limits are left out", () => {
  const { head, rows } = render(["--no-color"], data({ git: null, limits: { sevenDay: data().limits.sevenDay } }));
  assert.equal(head, "🤖 Opus 5.5 │ 🧠 30% │ ⏱️ 2m14s │ demo");
  assert.equal(rows.length, 1);

  const allHidden = render(["--hide=model,context,duration,dir,git,update", "--no-color"]);
  assert.equal(allHidden.head, null);
});

test("marks underline what a setting affects", () => {
  const { head } = renderStatus(data(), parseOptions(["--no-color"]).options, { mark: ["git"] });
  assert.match(head, /\x1b\[4mmain\*\x1b\[0m/);
});

test("formatCountdown", () => {
  const now = Date.now();
  assert.equal(formatCountdown(null), "?");
  assert.equal(formatCountdown(new Date(now - 1000)), "now");
  assert.equal(formatCountdown(new Date(now + 45 * MIN + 30000)), "in 45m");
  assert.equal(formatCountdown(new Date(now + 130 * MIN + 30000)), "in 2h10m");
  assert.equal(formatCountdown(new Date(now + (3 * 1440 + 240) * MIN + 30000)), "in 3d4h");
});

test("an unknown context size shows a dash, not 0%", () => {
  for (const contextPct of [null, undefined]) {
    const { head } = render(["--no-color"], data({ contextPct }));
    assert.equal(head, "🤖 Opus 5.5 │ 🧠 – │ ⏱️ 2m14s │ demo │ main*");
  }
  // The dash has no level color, and "left" has nothing to count down from
  assert.equal(render(["--show=left"], data({ contextPct: null })).head.split(" │ ")[1], "🧠 –");
  assert.equal(render(["--layout=compact", "--no-emoji", "--no-color"], data({ contextPct: null })).head.split(" │ ")[1], "ctx –");
  // 0 is a real value
  assert.match(render(["--no-color"], data({ contextPct: 0 })).head, /🧠 0%/);
});

test("cost, lines and git ahead/behind", () => {
  const d = data({ costUsd: 1.234, lines: { added: 156, removed: 23 }, git: { branch: "main", dirty: true, ahead: 2, behind: 1 } });
  assert.equal(render(["--add=cost,lines", "--no-color"], d).head, "🤖 Opus 5.5 │ 🧠 30% │ ⏱️ 2m14s │ demo │ main* ⇡2⇣1 │ $1.23 │ +156 −23");
  // Hidden by default, and left out while there is nothing to show
  assert.equal(render(["--no-color"], d).head, "🤖 Opus 5.5 │ 🧠 30% │ ⏱️ 2m14s │ demo │ main* ⇡2⇣1");
  const empty = data({ costUsd: null, lines: { added: 0, removed: 0 }, git: { branch: "dev", dirty: false, ahead: 0, behind: 3 } });
  assert.equal(render(["--add=cost,lines", "--no-color"], empty).head, "🤖 Opus 5.5 │ 🧠 30% │ ⏱️ 2m14s │ demo │ dev ⇣3");
});

test("context as tokens", () => {
  const d = data({ contextTokens: 46000, contextSize: 200000 });
  const head = (flags, x = d) => render([...flags, "--no-color", "--hide=duration,dir,git,model"], x).head;
  assert.equal(head(["--context=tokens"]), "🧠 46k/200k");
  assert.equal(head(["--context=both"]), "🧠 23% (46k/200k)");
  assert.equal(head(["--context=tokens", "--show=left"]), "🧠 154k left");
  assert.equal(head(["--context=both", "--show=left"]), "🧠 77% left (154k)");
  // The percentage Claude Code reports counts toward auto-compact; on its own it is shown as sent
  assert.equal(head(["--context=percent"]), "🧠 30%");
  const nearCompact = data({ contextPct: 85, contextTokens: 120000, contextSize: 200000 });
  assert.match(render(["--context=percent"], nearCompact).head, /\x1b\[31m85%/);
  assert.match(render(["--context=both"], nearCompact).head, /\x1b\[33m60% \(120k\/200k\)/);
  // Tokens come from the percentage when only the window size is known, and need a size
  assert.equal(head(["--context=tokens"], data({ contextSize: 1_000_000 })), "🧠 300k/1M");
  assert.equal(head(["--context=tokens"], data({ contextSize: null })), "🧠 30%");
  assert.equal(head(["--context=both"], data({ contextPct: null, contextSize: 200000 })), "🧠 –");
});

test("effort sits after the model once added, and only when Claude Code reports it", () => {
  assert.equal(render(["--no-color"], data({ effort: "high" })).head, "🤖 Opus 5.5 │ 🧠 30% │ ⏱️ 2m14s │ demo │ main*");
  assert.equal(render(["--add=effort", "--no-color"], data({ effort: "high" })).head, "🤖 Opus 5.5 │ 🎚️ high │ 🧠 30% │ ⏱️ 2m14s │ demo │ main*");
  assert.equal(render(["--add=effort", "--no-color", "--no-emoji"], data({ effort: "xhigh" })).head, "Opus 5.5 │ effort xhigh │ ctx 30% │ 2m14s │ demo │ main*");
  assert.equal(render(["--add=effort", "--no-color"], data({ effort: null })).head, "🤖 Opus 5.5 │ 🧠 30% │ ⏱️ 2m14s │ demo │ main*");
});

test("fast, thinking, api time and names show once added, and only when there is something to show", () => {
  const only = (key, d, extra = []) => render([`--add=${key}`, `--order=${key}`, "--hide=model,context,duration,dir,git", "--no-color", ...extra], d).head;
  assert.equal(only("fast", data({ fast: true })), "⚡ fast");
  assert.equal(only("fast", data({ fast: false })), null);
  assert.equal(only("thinking", data({ thinking: true }), ["--no-emoji"]), "thinking");
  assert.equal(only("api", data({ apiDurationMs: 48000 })), "📡 48s");
  assert.equal(only("api", data({ apiDurationMs: 48000 }), ["--no-emoji"]), "api 48s");
  assert.equal(only("api", data({ apiDurationMs: null })), null);
  assert.equal(only("worktree", data({ worktree: "my-feature" })), "🌳 my-feature");
  assert.equal(only("session", data({ session: "fix-login" }), ["--no-emoji"]), "fix-login");
  assert.equal(only("session", data({ session: "a".repeat(40) })), `💬 ${"a".repeat(31)}…`);
  assert.equal(only("agent", data({ agent: "reviewer" })), "🎭 reviewer");
  assert.equal(only("style", data({ style: "explanatory" })), "🎨 explanatory");
  assert.equal(only("style", data({ style: "default" })), null);
  assert.equal(only("vim", data({ vim: "NORMAL" })), "NORMAL");
  assert.equal(render(["--no-color"], data({ fast: true, thinking: true, vim: "NORMAL", session: "x" })).head, "🤖 Opus 5.5 │ 🧠 30% │ ⏱️ 2m14s │ demo │ main*");
});

test("the pull request shows its number and review state, as a link when it has a url", () => {
  const pr = (overrides = {}) => data({ pr: { number: 8, url: null, reviewState: "approved", kind: null, ...overrides } });
  const head = (flags, d) => render(["--add=pr", "--order=pr", "--hide=model,context,duration,dir,git", ...flags], d).head;
  assert.equal(head(["--no-color"], pr()), "🔀 #8 approved");
  assert.equal(head(["--no-color", "--no-emoji"], pr({ reviewState: "changes_requested" })), "PR #8 changes");
  assert.equal(head(["--no-color", "--no-emoji"], pr({ kind: "mr", reviewState: "draft" })), "MR !8 draft");
  assert.equal(head(["--no-color"], pr({ reviewState: null })), "🔀 #8");
  assert.equal(head(["--no-color"], pr({ reviewState: "constructor" })), "🔀 #8");
  assert.equal(head([], pr()), "🔀 #8 \x1b[32mapproved\x1b[0m");
  assert.equal(head([], pr({ reviewState: "pending" })), "🔀 #8 \x1b[33mpending\x1b[0m");
  assert.equal(head([], pr({ reviewState: "changes_requested" })), "🔀 #8 \x1b[31mchanges\x1b[0m");

  const url = "https://github.com/acme/demo/pull/8";
  assert.equal(head([], pr({ url, reviewState: null })), `\x1b]8;;${url}\x1b\\🔀 #8\x1b]8;;\x1b\\`);
  // The none theme and NO_COLOR promise no escape codes at all, links included
  assert.equal(head(["--no-color"], pr({ url })), "🔀 #8 approved");
  assert.equal(render(["--add=pr", "--order=pr", "--hide=model,context,duration,dir,git"], pr({ url }), true).head, "🔀 #8 approved");
  assert.equal(head(["--no-color"], data({ pr: null })), null);
});

const cacheHead = (flags, d) => render(["--add=cache", "--order=cache", "--hide=model,context,duration,dir,git", ...flags], d).head;
const spendLimits = (spendLimit) => data({ limits: { spendLimit } });
const renderAt = (columns, flags = []) => renderStatus(data(), parseOptions(["--no-color", ...flags]).options, { columns });

test("the prompt cache shows when it goes cold", () => {
  const cache = (warm, minutes) => data({ cache: { warm, expiresAt: minutes === null ? null : new Date(Date.now() + minutes * MIN + 30000) } });
  const head = cacheHead;
  assert.equal(head(["--no-color", "--reset=countdown"], cache(true, 42)), "💾 42m left");
  assert.match(head(["--no-color"], cache(true, 42)), /^💾 until \d\d:\d\d$/);
  assert.equal(head(["--no-color", "--no-emoji"], cache(true, null)), "cache warm");
  assert.equal(head(["--no-color"], cache(false, 42)), "💾 cold");
  assert.equal(head([], cache(false, null)), "💾 \x1b[33mcold\x1b[0m");
  // A cache whose time has passed is cold, whatever the stale flag says
  assert.equal(head(["--no-color"], cache(true, -5)), "💾 cold");
  assert.equal(head(["--no-color"], data({ cache: null })), null);
});

test("a gateway spend limit gets its own row, with amounts when the gateway sends them", () => {
  const limits = spendLimits;
  const withMoney = { percentage: 62.8, resetsAt: new Date(Date.now() + 130 * MIN + 30000), usedCredits: 31412, monthlyLimit: 50000, currency: "USD" };
  assert.deepEqual(render(["--no-color"], limits(withMoney)).rows, ["💳 Spend  ▓▓▓▓▓▓░░░░ 63%  $314.12 / $500"]);
  assert.deepEqual(render(["--no-color", "--no-emoji", "--reset=countdown"], limits({ ...withMoney, usedCredits: null, monthlyLimit: null })).rows, ["Spend   ▓▓▓▓▓▓░░░░ 63%  in 2h10m"]);
  assert.deepEqual(render(["--no-color"], limits({ ...withMoney, percentage: 140 })).rows, ["💳 Spend  ▓▓▓▓▓▓▓▓▓▓ 100%  $314.12 / $500"]);
  assert.match(render(["--no-color", "--layout=compact"], limits(withMoney)).head, / │ 💳 \$314\.12\/\$500$/);
  assert.deepEqual(render(["--no-color", "--hide=spend"], limits(withMoney)).rows, []);
  assert.equal(render(["--no-color"]).rows.length, 4);
});

test("display width counts emoji as two columns and ignores escape codes", () => {
  assert.equal(displayWidth("abc"), 3);
  assert.equal(displayWidth("🤖 Opus"), 7);
  assert.equal(displayWidth("⏱️ 5h"), 5);
  assert.equal(displayWidth("▓▓░░ 34% │ main* ⇡2"), 19);
  assert.equal(displayWidth("\x1b[32m30%\x1b[0m"), 3);
  assert.equal(displayWidth("\x1b]8;;https://example.com\x1b\\#8\x1b]8;;\x1b\\"), 2);
  assert.equal(displayWidth("日本"), 4);
  assert.deepEqual(wrapSegments(["aaaa", "bbbb", "cccc"], " | ", 11), ["aaaa | bbbb", "cccc"]);
  assert.deepEqual(wrapSegments(["aaaa", "bbbb"], " | ", null), ["aaaa | bbbb"]);
  assert.deepEqual(wrapSegments(["a-segment-wider-than-the-terminal", "b"], " | ", 10), ["a-segment-wider-than-the-terminal", "b"]);
  assert.equal(clip("abcdef", 4), "abc…");
});

test("a narrow terminal wraps the first line and shortens the limit rows", () => {
  const at = renderAt;
  const wide = at(120);
  assert.equal(wide.head, "🤖 Opus 5.5 │ 🧠 30% │ ⏱️ 2m14s │ demo │ main*");
  assert.equal(wide.rows[3], "💰 Extra  ▓▓▓▓▓▓▓▓▓▓ 18%  €15.60 / €85".replace("▓▓▓▓▓▓▓▓▓▓", "▓▓░░░░░░░░"));

  const narrow = at(30);
  assert.equal(narrow.head, "🤖 Opus 5.5 │ 🧠 30%\n⏱️ 2m14s │ demo │ main*");
  for (const line of [...narrow.head.split("\n"), ...narrow.rows]) assert.ok(displayWidth(line) <= 30, line);
  // Every row keeps the same bar width, so the bars still line up
  assert.deepEqual(narrow.rows.map((r) => (r.match(/[▓░]/g) ?? []).length), [3, 3, 3, 3]);
  assert.equal(narrow.rows[0], "⏱️ 5h  ▓░░ 34%  resets " + narrow.rows[0].slice(-5));
  assert.equal(narrow.rows[3], "💰 Extra  ▓░░ 18%");

  const tiny = at(16);
  assert.deepEqual(tiny.rows.slice(0, 2), ["⏱️ 5h  ▓░░ 34%", "📅 7d  ▓▓░ 63%"]);

  const compact = at(40, ["--layout=compact"]);
  assert.ok(compact.head.split("\n").length > 1);
  for (const line of compact.head.split("\n")) assert.ok(displayWidth(line) <= 40, line);
  assert.deepEqual(compact.rows, []);
});
