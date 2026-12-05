import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_OPTIONS, FIRST_LINE, OPT_IN, parseOptions, serializeOptions } from "../src/core/options.mjs";

const SEGMENT_ORDER = [...FIRST_LINE, "5h", "7d", "sonnet", "extra", "spend"];
const hiddenWith = (...keys) => SEGMENT_ORDER.filter((key) => OPT_IN.includes(key) || keys.includes(key));

test("no flags gives the defaults", () => {
  const { options, errors } = parseOptions([]);
  assert.deepEqual(errors, []);
  assert.deepEqual(options, { ...DEFAULT_OPTIONS, hidden: [...OPT_IN], order: [...DEFAULT_OPTIONS.order] });
  assert.deepEqual(serializeOptions(options), []);
});

test("parses every display flag", () => {
  const { options, errors } = parseOptions([
    "--theme=ocean", "--thresholds=60,90", "--no-emoji", "--hide=sonnet,dir", "--layout=compact",
    "--order=git,model", "--bar=braille", "--bar-width=12", "--separator=dot", "--show=left", "--reset=countdown",
  ]);
  assert.deepEqual(errors, []);
  assert.equal(options.theme, "ocean");
  assert.equal(options.accent, "bright-cyan");
  assert.deepEqual([options.thMedium, options.thHigh], [60, 90]);
  assert.equal(options.emoji, false);
  assert.deepEqual(options.hidden, hiddenWith("dir", "sonnet"));
  assert.equal(options.layout, "compact");
  assert.deepEqual(options.order, ["git", "model", ...FIRST_LINE.filter((key) => key !== "git" && key !== "model")]);
  assert.equal(options.bar, "braille");
  assert.equal(options.barWidth, 12);
  assert.equal(options.sep, "dot");
  assert.equal(options.left, true);
  assert.equal(options.countdown, true);
});

test("--colors starts from the current theme and switches to custom", () => {
  const { options } = parseOptions(["--theme=ocean", "--colors=high:bright-red"]);
  assert.equal(options.theme, "custom");
  assert.deepEqual([options.low, options.medium, options.high, options.accent], ["cyan", "blue", "bright-red", "bright-cyan"]);

  // Colorless themes start custom colors from the default palette, not from "none"
  const fromMono = parseOptions(["--theme=mono", "--colors=accent:magenta"]).options;
  assert.deepEqual([fromMono.low, fromMono.medium, fromMono.high, fromMono.accent], ["green", "yellow", "red", "magenta"]);
});

test("--no-color is the none theme", () => {
  assert.equal(parseOptions(["--no-color"]).options.theme, "none");
});

test("reports bad flags and keeps the rest", () => {
  const { options, errors } = parseOptions([
    "--theme=neon", "--hide=dir,clock", "--bar-width=2", "--thresholds=80,50", "--layout",
    "--no-emoji=yes", "--colors=low:pink", "--colors=glow:red", "stray", "--bar=dots",
  ]);
  assert.equal(errors.length, 9);
  assert.match(errors[0], /--theme: unknown value "neon"/);
  assert.match(errors[1], /--hide: unknown name "clock"/);
  assert.match(errors[2], /--bar-width/);
  assert.match(errors[3], /--thresholds/);
  assert.match(errors[4], /--layout needs a value/);
  assert.match(errors[5], /--no-emoji does not take a value/);
  assert.match(errors[6], /unknown color "pink"/);
  assert.match(errors[7], /unknown role "glow"/);
  assert.match(errors[8], /Unknown option: stray/);
  assert.equal(options.theme, "default");
  assert.deepEqual(options.hidden, [...OPT_IN]);
  assert.equal(options.bar, "dots");
});

test("serialize and parse round-trip", () => {
  const flags = [
    "--colors=low:cyan,medium:yellow,high:bright-red,accent:magenta", "--thresholds=40,85", "--no-emoji",
    "--hide=update,extra", "--add=cost", "--layout=compact", "--order=dir,git,model,context,duration,cost,lines,update,effort,fast,thinking,cache,api,worktree,pr,session,agent,style,vim",
    "--bar=line", "--bar-width=15", "--separator=slash", "--show=left", "--reset=countdown", "--context=both",
  ];
  const { options, errors } = parseOptions(flags);
  assert.deepEqual(errors, []);
  assert.deepEqual(serializeOptions(options), flags);
});

test("opt-in segments stay hidden until --add, in any flag order", () => {
  assert.deepEqual(parseOptions(["--hide=dir"]).options.hidden, hiddenWith("dir"));
  assert.deepEqual(parseOptions(["--add=lines", "--hide=dir"]).options.hidden, hiddenWith("dir").filter((key) => key !== "lines"));
  assert.deepEqual(parseOptions(["--hide=dir", `--add=${OPT_IN.join(",")}`]).options.hidden, ["dir"]);
  assert.deepEqual(serializeOptions(parseOptions(["--add=lines,cost,effort"]).options), ["--add=effort,cost,lines"]);
  assert.match(parseOptions(["--add=dir"]).errors[0], /--add: unknown name "dir". Use: effort, fast, thinking, cache, api, worktree, pr, cost, lines, session, agent, style, vim/);
  assert.match(parseOptions(["--context=words"]).errors[0], /--context: unknown value "words"/);
});

test("segments an order leaves out follow it in their default order", () => {
  assert.deepEqual(parseOptions(["--order=git,model"]).options.order.slice(0, 5), ["git", "model", "effort", "fast", "thinking"]);
  // An order saved before a segment existed keeps its segments where they were and puts the new ones last
  const saved = "--order=model,context,duration,dir,git,cost,lines,update";
  assert.deepEqual(parseOptions([saved]).options.order, [
    "model", "context", "duration", "dir", "git", "cost", "lines", "update",
    "effort", "fast", "thinking", "cache", "api", "worktree", "pr", "session", "agent", "style", "vim",
  ]);
});
