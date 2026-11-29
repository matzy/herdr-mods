import test from "node:test";
import assert from "node:assert/strict";
import {
  isLocalTerminalId, normPath, cwdMatches, parseEntry, extract,
  remaining, usageTone, usageColor, lerpHex, prTone, layoutFor, viewModel,
} from "./format.js";

const NOW = 1_800_000_000_000;
const at = (secs) => NOW / 1000 + secs;

test("isLocalTerminalId", () => {
  assert.equal(isLocalTerminalId("t3d"), true);
  assert.equal(isLocalTerminalId("vps/t7"), false);
  assert.equal(isLocalTerminalId("../x"), false);
  assert.equal(isLocalTerminalId(""), false);
  assert.equal(isLocalTerminalId(null), false);
});

test("normPath", () => {
  assert.equal(normPath("D:\\p\\x\\"), normPath("d:/p/x"));
  assert.equal(normPath("\\\\?\\D:\\p\\x"), "d:/p/x");
  assert.equal(normPath("/Home/Me/"), "/Home/Me"); // POSIX keeps case
  assert.equal(normPath("/"), "/");
  assert.equal(normPath(null), "");
});

test("cwdMatches: any of the session's folders", () => {
  const data = { cwd: "D:\\p\\wt\\a", workspace: { current_dir: "D:\\p\\wt\\a", project_dir: "D:\\p" } };
  assert.equal(cwdMatches("d:/p/wt/a/", data), true);
  assert.equal(cwdMatches("D:/p", data), true);
  assert.equal(cwdMatches("D:/other", data), false);
  assert.equal(cwdMatches(null, data), true);
  assert.equal(cwdMatches("D:/other", {}), true);
});

test("parseEntry", () => {
  assert.equal(parseEntry(""), null);
  assert.equal(parseEntry(null), null);
  assert.equal(parseEntry("{not json"), null);
  assert.equal(parseEntry("[]"), null);
  assert.equal(parseEntry('{"receivedAt":1}'), null);
  const e = parseEntry('{"receivedAt":5,"terminal":"t1","data":{"a":1}}');
  assert.deepEqual(e, { receivedAt: 5, terminal: "t1", data: { a: 1 } });
});

test("extract: the real sample (no pr)", () => {
  const m = extract({
    data: {
      session_name: "matzy-claude-footer-statusline",
      model: { id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" },
      effort: { level: "medium" },
      context_window: { used_percentage: 10 },
      rate_limits: {
        five_hour: { used_percentage: 53, resets_at: 1795780200 },
        seven_day: { used_percentage: 20, resets_at: 1796284800 },
      },
    },
  });
  assert.equal(m.topic, "matzy-claude-footer-statusline");
  assert.equal(m.pr, null);
  assert.equal(m.model, "Sonnet 5.5");
  assert.equal(m.ctx, 10);
  assert.deepEqual(m.five, { pct: 53, resetsAt: 1795780200 });
});

test("extract: missing and wrongly typed fields are dropped", () => {
  const m = extract({
    data: {
      session_name: 5,
      model: { id: "claude-x" },
      context_window: { used_percentage: null },
      rate_limits: { five_hour: { used_percentage: "x" }, seven_day: { used_percentage: 1, resets_at: 1.8e12 } },
      pr: { number: "7" },
    },
  });
  assert.equal(m.topic, null);
  assert.equal(m.model, "claude-x"); // falls back to the id
  assert.equal(m.effort, null);
  assert.equal(m.ctx, null);
  assert.equal(m.pr, null);
  assert.equal(m.five, null);
  assert.equal(m.seven.resetsAt, 1.8e9); // milliseconds are folded to seconds
});

test("remaining", () => {
  assert.equal(remaining(at(-1), NOW), null);
  assert.equal(remaining(at(59), NOW), "<1m");
  assert.equal(remaining(at(61), NOW), "2m");
  assert.equal(remaining(at(35 * 60), NOW), "35m");
  assert.equal(remaining(at(3600), NOW), "1h");
  assert.equal(remaining(at(2 * 3600 + 10 * 60), NOW), "2h10m");
  assert.equal(remaining(at(24 * 3600), NOW), "1d");
  assert.equal(remaining(at(3 * 86400 + 4 * 3600), NOW), "3d4h");
  assert.equal(remaining(undefined, NOW), null);
});

test("prTone", () => {
  assert.equal(prTone("approved"), "done");
  assert.equal(prTone("changes_requested"), "blocked");
  assert.equal(prTone("draft"), "dim");
  assert.equal(prTone("whatever"), "muted");
});

test("lerpHex", () => {
  assert.equal(lerpHex("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(lerpHex("#f00", "#00f", 0), "#ff0000");
  assert.equal(lerpHex("#ff0000", "#0000ff", 1), "#0000ff");
  assert.equal(lerpHex("#ff0000", "#0000ff", 5), "#0000ff"); // clamped
  assert.equal(lerpHex("red", "#0000ff", 0.5), null);
  assert.equal(lerpHex("#ffcc0080", "#ff000080", 1), "#ff000080"); // alpha kept
});

test("usageColor: base below 50, yellow turning red above", () => {
  const p = { base: "#112233", warn: "#ffff00", hot: "#ff0000" };
  assert.equal(usageColor(null, p), "#112233");
  assert.equal(usageColor(49, p), "#112233");
  assert.equal(usageColor(50, p), "#ffff00");
  assert.equal(usageColor(75, p), "#ff8000");
  assert.equal(usageColor(100, p), "#ff0000");
  // Not hex: steps instead of blending.
  const q = { base: "b", warn: "w", hot: "h" };
  assert.equal(usageColor(60, q), "w");
  assert.equal(usageColor(90, q), "h");
});

test("usageTone", () => {
  assert.deepEqual(usageTone(42, "muted"), { usage: 42, base: "muted" });
  assert.deepEqual(usageTone(null, "muted"), { usage: null, base: "muted" });
});

test("layoutFor drops effort, then model/resets, then PR", () => {
  assert.deepEqual(layoutFor(800), { effort: true, model: true, resets: true, bars: true, pr: true });
  assert.deepEqual(layoutFor(600), { effort: false, model: true, resets: true, bars: true, pr: true });
  assert.deepEqual(layoutFor(500), { effort: false, model: false, resets: false, bars: true, pr: true });
  assert.deepEqual(layoutFor(450), { effort: false, model: false, resets: false, bars: false, pr: true });
  assert.deepEqual(layoutFor(300), { effort: false, model: false, resets: false, bars: false, pr: false });
  assert.equal(layoutFor(null).effort, true);
});

const text = (items) => items.map((i) => i.parts.map((p) => p.text).join("")).join(" | ");

test("viewModel: full", () => {
  const m = {
    topic: "t", pr: { number: 3, state: "changes_requested" }, model: "M", effort: "high",
    ctx: 42, five: { pct: 91, resetsAt: at(2 * 3600) }, seven: { pct: 5, resetsAt: at(86400 * 3) },
  };
  const v = viewModel(m, NOW, 900);
  assert.equal(text(v.left), "t | PR #3 changes requested | M | high");
  assert.equal(text(v.right), "ctx 42% | 5h 91% ↻2h | 7d 5% ↻3d");
  assert.deepEqual(v.right[1].parts[1].tone, { usage: 91, base: "muted" });
});

test("viewModel: icons and bars", () => {
  const m = { topic: null, pr: null, model: "M", effort: null, ctx: 42,
    five: { pct: 91, resetsAt: at(3600) }, seven: null };
  const wide = viewModel(m, NOW, 900);
  assert.equal(wide.left[0].icon, "sparkle");
  assert.equal(wide.right[0].icon, undefined);
  assert.equal(wide.right[0].label, "ctx ");
  assert.deepEqual(wide.right[0].bar, { pct: 42, tone: { usage: 42, base: "accent" } });
  assert.deepEqual(wide.right[1].bar, { pct: 91, tone: { usage: 91, base: "accent" } });
  assert.equal(wide.right[1].icon, "clock");
  assert.equal(wide.right[1].label, "5h ");
  const narrow = viewModel(m, NOW, 450);
  assert.equal(narrow.right[0].bar, undefined); // text only
  assert.equal(narrow.right[1].bar, undefined);
});

test("viewModel: past reset hides the old percentage; narrow drops resets", () => {
  const m = { topic: null, pr: null, model: null, effort: null, ctx: null,
    five: { pct: 99, resetsAt: at(-5) }, seven: { pct: 20, resetsAt: at(600) } };
  assert.equal(text(viewModel(m, NOW, 900).right), "5h reset | 7d 20% ↻10m");
  assert.equal(text(viewModel(m, NOW, 450).right), "5h reset | 7d 20%");
});

test("viewModel: nothing to show", () => {
  assert.deepEqual(viewModel(null, NOW, 900), { left: [], right: [] });
  const empty = { topic: null, pr: null, model: null, effort: null, ctx: null, five: null, seven: null };
  assert.deepEqual(viewModel(empty, NOW, 900), { left: [], right: [] });
});
