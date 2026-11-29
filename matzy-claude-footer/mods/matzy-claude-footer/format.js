// Pure helpers for matzy-claude-footer. No host imports, so node can test them; the
// time is always passed in.

const MAX_TEXT = 200;
const FALLBACK_TONE = "muted";

const str = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, MAX_TEXT) : null);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// `terminal` ids that map to a file name. Remote ones carry `machine/` and are skipped.
export function isLocalTerminalId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

// Windows paths come as `D:\p\x`, `d:/p/x/` or `\\?\D:\p\x`; compare them alike.
export function normPath(p) {
  if (typeof p !== "string" || !p) return "";
  let s = p.replace(/\\/g, "/").replace(/^\/\/\?\//, "");
  while (s.length > 1 && s.endsWith("/")) s = s.slice(0, -1);
  return /^[A-Za-z]:/.test(s) || s.startsWith("//") ? s.toLowerCase() : s;
}

// The file's session must have started where this pane is, or the terminal id
// was reused by something else. Any of the session's folders counts: Claude may
// have moved into a worktree since it started.
export function cwdMatches(paneCwd, data) {
  const want = normPath(paneCwd);
  if (!want) return true;
  const have = [data?.cwd, data?.workspace?.current_dir, data?.workspace?.project_dir]
    .map(normPath)
    .filter(Boolean);
  return have.length === 0 || have.includes(want);
}

// `{ receivedAt, terminal, data }`, or null when absent, empty or broken.
export function parseEntry(text) {
  if (typeof text !== "string" || !text.trim()) return null;
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  if (!v.data || typeof v.data !== "object" || Array.isArray(v.data)) return null;
  return { receivedAt: num(v.receivedAt), terminal: str(v.terminal), data: v.data };
}

function windowOf(w) {
  if (!w || typeof w !== "object") return null;
  const pct = num(w.used_percentage);
  let resetsAt = num(w.resets_at);
  if (resetsAt !== null && resetsAt > 1e12) resetsAt = Math.floor(resetsAt / 1000);
  if (pct === null && resetsAt === null) return null;
  return { pct, resetsAt };
}

// Keep only what the bar shows, each field checked. `sig` of this is what
// decides whether anything needs redrawing.
export function extract(entry) {
  const d = entry?.data;
  if (!d) return null;
  const prNumber = num(d.pr?.number);
  return {
    topic: str(d.session_name),
    pr: prNumber === null ? null : { number: prNumber, state: str(d.pr?.review_state) },
    model: str(d.model?.display_name) ?? str(d.model?.id),
    effort: str(d.effort?.level),
    ctx: num(d.context_window?.used_percentage),
    five: windowOf(d.rate_limits?.five_hour),
    seven: windowOf(d.rate_limits?.seven_day),
  };
}

// "<1m", "42m", "2h10m", "3d4h". Rounded up. null once it has passed.
export function remaining(resetsAtSec, nowMs) {
  if (typeof resetsAtSec !== "number") return null;
  const secs = resetsAtSec - nowMs / 1000;
  if (secs <= 0) return null;
  if (secs < 60) return "<1m";
  const mins = Math.ceil(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return mins % 60 ? `${hours}h${mins % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d${hours % 24}h` : `${days}d`;
}

// Below this, the usual colour; from here up it goes yellow, then red at 100%.
export const WARN_FROM = 50;

// A usage tone is data, not a name: `{ usage, base }`. The view turns it into a
// colour with usageColor, so the mod can blend theme colours.
export function usageTone(pct, base) {
  return { usage: typeof pct === "number" ? pct : null, base };
}

const hex = (s) => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(typeof s === "string" ? s.trim() : "");
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(h.length === 8 ? parseInt(h.slice(6, 8), 16) : 255);
};

// Blend two #rgb / #rrggbb / #rrggbbaa colours; null when either is something else.
export function lerpHex(from, to, k) {
  const a = hex(from);
  const b = hex(to);
  if (!a || !b) return null;
  const t = Math.min(1, Math.max(0, k));
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  if (c[3] === 255) c.pop(); // opaque: plain #rrggbb
  return "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
}

// `base` below WARN_FROM, then `warn` blending into `hot` as usage reaches 100%.
// If the theme's colours aren't hex it steps instead of blending.
export function usageColor(pct, { base, warn, hot }) {
  if (typeof pct !== "number" || pct < WARN_FROM) return base;
  const k = (pct - WARN_FROM) / (100 - WARN_FROM);
  return lerpHex(warn, hot, k) ?? (k < 0.5 ? warn : hot);
}

export function prTone(state) {
  switch (state) {
    case "approved": return "done";
    case "changes_requested": return "blocked";
    case "draft": return "dim";
    default: return "muted";
  }
}

// What to drop as the bar narrows. Usage on the right goes last.
export function layoutFor(width) {
  const w = typeof width === "number" && width > 0 ? width : Infinity;
  return {
    effort: w >= 720,
    model: w >= 560,
    resets: w >= 560,
    bars: w >= 480,
    pr: w >= 400,
  };
}

const bar = (pct, show) => (show.bars && typeof pct === "number" ? { pct, tone: usageTone(pct, "accent") } : undefined);

const usageItem = (id, label, win, nowMs, show) => {
  if (!win) return null;
  const left = win.resetsAt === null ? undefined : remaining(win.resetsAt, nowMs);
  if (win.resetsAt !== null && left === null) {
    return { id, parts: [{ text: `${label} reset`, tone: "dim" }] };
  }
  if (win.pct === null) return null;
  const parts = [
    { text: `${label} `, tone: "dim" },
    { text: `${Math.round(win.pct)}%`, tone: usageTone(win.pct, "muted") },
  ];
  if (show.resets && left) parts.push({ text: ` ↻${left}`, tone: "dim" });
  return { id, parts, label: `${label} `, bar: bar(win.pct, show), icon: id === "five" ? "clock" : undefined };
};

// Items are `{ id, parts: [{ text, tone }], icon?, bar?: { pct, tone } }`; `tone`
// is a theme() name. An item with a bar draws `[icon] label [bar] value`.
export function viewModel(model, nowMs, width) {
  if (!model) return { left: [], right: [] };
  const show = layoutFor(width);
  const left = [];
  if (model.topic) left.push({ id: "topic", parts: [{ text: model.topic, tone: "foreground" }], grow: true });
  if (model.pr && show.pr) {
    const parts = [{ text: `PR #${model.pr.number}`, tone: "muted" }];
    if (model.pr.state) parts.push({ text: ` ${model.pr.state.replace(/_/g, " ")}`, tone: prTone(model.pr.state) });
    left.push({ id: "pr", parts });
  }
  if (model.model && show.model) {
    left.push({ id: "model", icon: "sparkle", parts: [{ text: model.model, tone: "muted" }] });
  }
  if (model.effort && show.effort) left.push({ id: "effort", parts: [{ text: model.effort, tone: "dim" }] });

  const right = [];
  if (model.ctx !== null) {
    right.push({
      id: "ctx",
      parts: [
        { text: "ctx ", tone: "dim" },
        { text: `${Math.round(model.ctx)}%`, tone: usageTone(model.ctx, "muted") },
      ],
      label: "ctx ",
      bar: bar(model.ctx, show),
    });
  }
  const five = usageItem("five", "5h", model.five, nowMs, show);
  const seven = usageItem("seven", "7d", model.seven, nowMs, show);
  if (five) right.push(five);
  if (seven) right.push(seven);
  return { left, right };
}

export const SAMPLE = {
  topic: "matzy-claude-footer-statusline",
  pr: { number: 12, state: "approved" },
  model: "Sonnet 5.5",
  effort: "medium",
  ctx: 10,
  five: { pct: 53, resetsAt: Math.floor(Date.now() / 1000) + 35 * 60 },
  seven: { pct: 20, resetsAt: Math.floor(Date.now() / 1000) + 3 * 86400 },
};
