// Needs you: hold alt and press n (keys.json: "matzy-needs-you.next") to list the agents waiting
// for the person (blocked first, then done; oldest first). Each further alt-n steps down the list
// (alt-shift-n: up); letting go of alt goes to the chosen agent. Esc or alt-q cancels, a click goes.
// A quick tap of alt-n therefore jumps straight to the oldest agent that needs you.
//
// Three parts share this mod. The tracker is a 1px block in the layout that stays
// alive: it receives the key commands and opens the list. The list is the dialog. The stray is
// a popup nobody asked for (mod.open:matzy-needs-you) and closes itself.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import {
  props, agents, panes, theme, run, notify, shared, setShared, nextCommand,
  openOverlay, closeOverlay, checking, window as appWindow, spaces, exec,
} from "herdr";
import { spaceFolder, isLinked, mainRoot, isUnder, parentLabel } from "./parents.js";

const ROW_H = 36;
const VISIBLE = 10;
const WIDTH = 700;
const CHROME = 76; // padding + gap + footer
const TICK_MS = 100;
const BEAT_MS = 500; // the list writes a heartbeat this often
const STALE_MS = 1500; // an open list without a heartbeat for this long is dead
const OPENING_MS = 1000; // a list that has not come up after this long is dead
const OPEN_GUARD_MS = 30; // commands this soon after the list came up were counted as pending
const MAX_PENDING = 64;
const GIT_TIMEOUT_MS = 3000; // the list is short-lived: a slow answer is no use
const GRACE_MS = 1200; // longer than the longest Windows key repeat delay (1s)
const TOAST_MS = 1500; // one "nothing waiting" toast per held alt-n
const RANK = { blocked: 0, done: 1 };

// Saving this file reloads the module, but the tracker may keep running the old build while new
// lists are made from the new one: module variables are NOT shared between them. They talk only
// through shared "matzy-needs-you.open" { token, id, at, beat, ready, pending }, shared
// "matzy-needs-you.tracker" (mark of the tracker that handles commands) and the overlay's props
// { role, token, steps }. Those shapes are a contract between versions: do not rename fields.
const OPEN = "matzy-needs-you.open";
const OWNER = "matzy-needs-you.tracker";
const newToken = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const fresh = (o, now) => Boolean(o) && typeof o === "object" &&
  (o.ready ? Math.abs(now - o.beat) <= STALE_MS : Math.abs(now - o.at) <= OPENING_MS);
const clamp = (n) => Math.max(-MAX_PENDING, Math.min(MAX_PENDING, n));

// blocked first, then done; inside each the oldest first (a smaller seq changed longer ago).
function waiting() {
  return agents()
    .filter((a) => RANK[a.status] !== undefined)
    .sort((x, y) => RANK[x.status] - RANK[y.status] || x.seq - y.seq
      || (x.address < y.address ? -1 : x.address > y.address ? 1 : 0));
}

// The checkout at a folder, or null: not a repository, or git could not be asked. Read only.
async function readCheckout(cwd, on) {
  try {
    const r = await exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
      { cwd, on, timeout: GIT_TIMEOUT_MS });
    const [top, common] = r.stdout.split(/\r?\n/);
    return r.code === 0 && top && common ? { top, common } : null;
  } catch {
    return null;
  }
}

// The space's avatar as the sidebar draws it: its color (shared "space.colors") and first letter.
const AVATAR_COLORS = {
  ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a",
};
function avatar(t, a) {
  const color = (shared("space.colors") ?? {})[a.space] ?? "ansi6";
  const fill = color.startsWith("#") ? color : (AVATAR_COLORS[color] ?? t[color] ?? t.accent);
  return div().size(16).flex_none().rounded(5).bg(fill).flex().items_center().justify_center()
    .text_size(10).font_bold().text_color("#ffffff")
    .child([...(a.space_name ?? "")][0]?.toUpperCase() ?? "?");
}

// Shown by `herdr-app check` when no agent is waiting.
const SAMPLE = [
  { address: "sample/1", pane: "p1", status: "blocked", seq: 1, app: "claude-code", title: "Run the tests?",
    pane_name: null, space_name: "herdr-app", tab_name: "1", program: { name: "Claude Code", icon: null, tint: false } },
  { address: "sample/2", pane: "p2", status: "done", seq: 2, app: "codex", title: "Refactor finished",
    pane_name: null, space_name: "web-app-signup", sample_parent: "web-app", tab_name: "2",
    program: { name: "Codex", icon: null, tint: false } },
];

export default class NeedsYou extends View {
  init(given, cx) {
    const p = props() ?? given ?? {};
    this.part = checking() || p.role === "list" ? new List()
      : p.overlay ? new Stray() : new Tracker();
    this.part.init(p, cx);
  }
  close() { this.part.close?.(); }
  render(cx) { return this.part.render(cx); }
}

// mod.open:matzy-needs-you (the palette, an old key): nothing to show.
class Stray {
  init(p) { try { closeOverlay(p.overlay); } catch {} }
  render() { return div(); }
}

class Tracker {
  init(_p, cx) {
    if (checking()) return;
    this.closed = false;
    this.emptyAt = 0;
    this.gen = newToken();
    setShared(OWNER, this.gen);
    // A record left by a previous run: drop it without closing anything (its id may be reused).
    const o = shared(OPEN);
    if (o && !fresh(o, Date.now())) setShared(OPEN, null);
    cx.spawn(async () => {
      for (;;) {
        const c = await nextCommand();
        // A newer tracker took over (module reloaded): step down.
        if (this.closed || shared(OWNER) !== this.gen) return;
        try {
          if (c === "next") this.start(1);
          else if (c === "prev") this.start(-1);
          else if (c === "cancel") this.cancel();
          // down / up: the open list takes them itself
        } catch (e) { console.log("matzy-needs-you", e); }
      }
    });
  }

  start(dir) {
    const now = Date.now();
    const o = shared(OPEN);
    if (fresh(o, now)) {
      // Opening: count the presses for the list. Ready: the list counts them itself.
      if (!o.ready) setShared(OPEN, { ...o, pending: clamp((o.pending || 0) + dir) });
      return;
    }
    if (o?.id != null) { try { closeOverlay(o.id); } catch {} } // dead list: clear it and open anew
    const n = waiting().length;
    if (!n) {
      if (o) setShared(OPEN, null);
      if (now - this.emptyAt > TOAST_MS)
        notify({ title: "No agent needs you", level: "info" });
      this.emptyAt = now; // every repeat refreshes it, so a held key toasts once
      return;
    }
    const token = newToken();
    // Written before openOverlay: the list may come up inside that call.
    setShared(OPEN, { token, id: null, at: now, beat: now, ready: false, pending: 0 });
    let id = null;
    try {
      id = openOverlay({
        mod: "matzy-needs-you", kind: "dialog", modal: true,
        props: { role: "list", token, steps: dir > 0 ? 0 : -1 }, // next: the oldest row, prev: the last
        width: WIDTH, height: Math.min(n, VISIBLE) * ROW_H + CHROME,
      });
    } catch {
      if (shared(OPEN)?.token === token) setShared(OPEN, null);
      return;
    }
    // Read again before adding the id: the list may already have published (ready) over it.
    const cur = shared(OPEN);
    if (id != null && cur?.token === token && cur.id == null) setShared(OPEN, { ...cur, id });
  }

  // A ready list closes itself; this reaches one that is still opening or has stopped beating.
  cancel() {
    const o = shared(OPEN);
    if (!o) return;
    if (fresh(o, Date.now()) && o.ready) return;
    if (o.id != null) { try { closeOverlay(o.id); } catch {} }
    setShared(OPEN, null);
  }

  close() { this.closed = true; }
  render() { return div().size_full(); }
}

class List {
  init(p, cx) {
    this.id = p.overlay ?? null;
    this.token = typeof p.token === "string" ? p.token : newToken();
    this.done = false;
    this.alt = null; // true: seen held, false: seen released, null: no evidence yet
    this.nUp = false; // n seen released since its last press
    this.last = this.lastN = Date.now();
    this.scrolledTo = -1; // the row the list was last scrolled to
    this.lost = 0;
    this.sel = null; // selected address
    this.index = 0; // its last row, used when it drops out
    this.sig = "";
    this.parents = {}; // space id -> parent name, filled in as git answers
    this.asked = new Set(); // space ids already looked up
    this.checkouts = new Map(); // [machine, folder] -> the pending or finished read
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    if (checking()) return;
    const now = Date.now();
    const o = shared(OPEN);
    // Cancelled while opening, or replaced by another list (a list from an older build has no token).
    const stale = typeof p.token === "string" ? o?.token !== p.token : Boolean(o) && fresh(o, now);
    if (stale) {
      this.done = true;
      if (this.id) { try { closeOverlay(this.id); } catch {} }
      return;
    }
    const rows = waiting();
    if (!rows.length) { this.finish(); return; }
    const pending = o?.token === this.token ? clamp(Number(o.pending) || 0) : 0;
    const k = (Number.isInteger(p.steps) ? p.steps : 0) + pending;
    this.index = ((k % rows.length) + rows.length) % rows.length;
    this.sel = rows[this.index].address;
    this.opened = this.beatAt = now;
    this.publish(now);
    this.lookup(rows, cx);
    this.handle.focus();
    cx.timer.after(60, () => { if (!this.done) this.handle.focus(); });
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (this.done) return;
        cx.notify(); // outside the try: a replaced build's loop ends here
        try {
          if (c === "cancel") this.cancel();
          else if (c === "down") this.move(1, false, cx); // alt-down / alt-j
          else if (c === "up") this.move(-1, false, cx); // alt-up / alt-k / alt-p
          // Commands queued while the list was opening were counted as pending already.
          else if ((c === "next" || c === "prev") && Date.now() - this.opened >= OPEN_GUARD_MS)
            this.move(c === "next" ? 1 : -1, true, cx);
        } catch (e) { console.log("matzy-needs-you", e); }
      }
    });
  }

  // Finds the parent of each row's space. Rows are drawn without it until git has answered.
  lookup(rows, cx) {
    for (const id of new Set(rows.map((a) => a.space))) {
      if (this.asked.has(id)) continue;
      this.asked.add(id);
      cx.spawn(async (cx) => {
        try {
          const parent = await this.parentOf(id);
          if (this.done || !parent) return;
          this.parents[id] = parent;
          cx.notify();
        } catch (e) { console.log("matzy-needs-you", e); }
      });
    }
  }

  // Only a worktree has a parent: the space with the main checkout, else the repository's name.
  async parentOf(id) {
    const all = spaces();
    const ps = panes();
    const space = all.find((s) => s.id === id);
    if (!space) return null;
    const on = space.machine ?? null;
    const checkout = await this.checkoutAt(spaceFolder(space, ps), on);
    if (!checkout || !isLinked(checkout)) return null;
    // Only spaces in or under the main checkout's folder can be it: git is not run in the others.
    const root = mainRoot(checkout.common);
    const near = all.filter((s) => s.id !== id && (s.machine ?? null) === on && isUnder(spaceFolder(s, ps), root));
    const others = await Promise.all(near.map(async (s) =>
      ({ name: s.name, checkout: await this.checkoutAt(spaceFolder(s, ps), on) })));
    return parentLabel(checkout, others);
  }

  checkoutAt(cwd, on) {
    if (!cwd) return null;
    const key = JSON.stringify([on, cwd]);
    if (!this.checkouts.has(key)) this.checkouts.set(key, readCheckout(cwd, on));
    return this.checkouts.get(key);
  }

  publish(now) {
    setShared(OPEN, { token: this.token, id: this.id, at: this.opened, beat: now, ready: true, pending: 0 });
  }

  clearRecord() {
    try { if (shared(OPEN)?.token === this.token) setShared(OPEN, null); } catch {}
  }

  // Where the selection is in these rows; falls back to the old row's place.
  resolve(rows) {
    if (!rows.length) return -1;
    const i = rows.findIndex((a) => a.address === this.sel);
    return i >= 0 ? i : Math.min(this.index, rows.length - 1);
  }

  adopt(rows) {
    const i = this.resolve(rows);
    if (i < 0) return;
    this.index = i;
    this.sel = rows[i].address;
  }

  // A command says alt is held now. isN: it came with an n press (so wait for that n to be released).
  move(dir, isN, cx) {
    if (this.done) return;
    const now = Date.now();
    this.last = now;
    if (isN) { this.lastN = now; this.nUp = false; }
    if (this.alt === false || this.handle.is_focused()) this.alt = true;
    const rows = waiting();
    if (!rows.length) return;
    const i = (((this.resolve(rows) + dir) % rows.length) + rows.length) % rows.length;
    this.index = i;
    this.sel = rows[i].address;
    try { this.scroll.scroll_to_item(i); } catch {}
    cx.notify();
  }

  // Every key and modifier event says whether alt is down.
  seen(m) {
    if (m?.alt) { this.alt = true; this.last = Date.now(); }
    else this.alt = false;
  }

  // Alt is up: go, once n is up too (a repeating n would type into the agent we jump to).
  settle() {
    if (this.done) return;
    const now = Date.now();
    if (this.alt === false) {
      if (this.nUp || now - this.lastN >= GRACE_MS) this.commit(this.sel);
    } else if (this.alt === null && now - this.last >= GRACE_MS) {
      if (this.handle.is_focused()) this.commit(this.sel); else this.cancel();
    }
  }

  finish() {
    this.done = true;
    this.clearRecord();
    if (this.id) { try { closeOverlay(this.id); } catch {} }
  }

  cancel() { if (!this.done) this.finish(); }

  // By address, read again now: the row may have moved or gone since it was drawn.
  commit(address) {
    if (this.done) return;
    const a = agents().find((x) => x.address === address);
    // No longer waiting (or gone): close without going anywhere. Staying open would let the
    // next tick pick another row and go there before the person has seen it.
    if (!a || RANK[a.status] === undefined) return this.cancel();
    this.finish();
    try {
      if (panes().some((p) => p.pane === a.pane)) run("pane.focus", { pane: a.pane });
      else run("terminal.peek", { terminal: a.address });
    } catch (e) {
      notify({ title: "Couldn't go to the agent", body: String(e?.message ?? e), level: "error" });
    }
  }

  tick(cx) {
    if (this.done) return;
    const now = Date.now();
    const o = shared(OPEN);
    if (o && o.token !== this.token) return this.cancel(); // replaced by another list
    if (!o || now - this.beatAt >= BEAT_MS) { this.beatAt = now; this.publish(now); }
    const rows = waiting();
    if (!rows.length) return this.cancel();
    if (appWindow()?.active === false) return this.cancel(); // the release would go elsewhere
    const picked = this.sel;
    this.adopt(rows);
    // The selected agent left the list and another row took its place: with alt up, that row was
    // never looked at, so don't go there.
    if (this.sel !== picked && this.alt !== true) return this.cancel();
    // Keep the selection in view: after rows came or went above it, and once at the start (the
    // list has not been built yet when init picks the first row).
    if (this.scrolledTo !== this.index) {
      this.scrolledTo = this.index;
      try { this.scroll.scroll_to_item(this.index); } catch {}
    }
    const sig = rows.map((a) => `${a.address}:${a.status}`).join("|");
    if (sig !== this.sig) {
      this.lookup(rows, cx);
      cx.notify();
    }
    if (this.handle.is_focused()) {
      this.lost = 0;
    } else {
      this.handle.focus();
      // No keyboard for a while: what we saw about alt can't be trusted any more.
      if (++this.lost >= 3 && this.alt === true) { this.alt = null; this.last = Date.now(); }
    }
    this.settle();
  }

  onKey(e, cx) {
    if (this.done) return;
    if (e.key === "escape") { cx.stop_propagation(); return this.cancel(); }
    this.seen(e.modifiers);
    if (e.key === "n") { this.nUp = false; this.lastN = Date.now(); }
    if (e.modifiers?.alt) { this.settle(); return; } // alt-n and friends: keys.json's
    cx.stop_propagation(); // plain keys, a repeating n included, go nowhere
    this.settle();
  }

  onKeyUp(e, cx) {
    if (this.done) return;
    this.seen(e.modifiers);
    if (e.key === "n") { this.nUp = true; }
    this.settle();
  }

  close() {
    this.done = true;
    this.clearRecord();
    try { this.handle.release(); } catch {}
    try { this.scroll.release(); } catch {}
  }

  render() {
    const t = theme();
    let rows = waiting();
    if (checking() && !rows.length) rows = SAMPLE;
    this.sig = rows.map((a) => `${a.address}:${a.status}`).join("|");
    const at = Math.max(0, this.resolve(rows));
    const hint = "Alt+N / ↑↓ / J K / P to select · release Alt to go · Esc or Alt+Q to cancel";
    return v_flex().id("matzy-needs-you").size_full().p(8).gap(6).track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_key_up((e, cx) => this.onKeyUp(e, cx))
      .on_modifiers_changed((e, cx) => {
        if (this.done) return;
        this.seen(e.modifiers);
        this.settle();
      })
      .child(v_flex().id("mny-list").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll)
        .children(rows.map((a, i) => this.row(t, a, i === at))))
      .child(div().flex_none().px(10).text_size(11).text_color(t.dim).child(hint));
  }

  row(t, a, on) {
    const pic = !a.program?.icon ? null
      : a.program.tint ? svg(a.program.icon).size(14).flex_none().text_color(t.foreground)
      : image(a.program.icon).w(14).h(14).flex_none();
    const label = a.pane_name || a.title || "";
    return h_flex().id(`mny-${a.address}`).h(ROW_H).flex_none().px(10).gap(8).items_center().rounded(8)
      .bg(on ? t.selected : "#00000000").text_color(on ? t.foreground : t.muted)
      .hover((s) => s.bg(on ? t.selected : t.hover))
      .on_click(() => this.commit(a.address)) // the address, not the index
      .child(h_flex().w(72).flex_none().items_center().child(this.badge(t, a)))
      .when(Boolean(pic), (el) => el.child(pic))
      // [icon] Claude Code - [avatar] parent / space  what it says
      .child(div().flex_none().max_w(110).truncate().text_size(10.5).text_color(t.dim)
        .child(a.program?.name || a.app || a.address))
      .child(div().flex_none().text_color(t.dim).child("-"))
      .child(avatar(t, a))
      .child(this.where(a))
      .child(div().flex_1().min_w(0).truncate().text_size(12).child(label));
  }

  // The parent in the normal weight, only the space itself in bold.
  where(a) {
    const name = a.space_name;
    const found = a.sample_parent ?? this.parents[a.space];
    const parent = found !== name ? found : null;
    return h_flex().flex_none().max_w(280).items_center().overflow_hidden()
      .when(Boolean(parent), (el) => el
        .child(div().flex_initial().min_w(0).truncate().child(parent))
        .child(div().flex_none().child(" / ")))
      .child(div().flex_initial().min_w(0).truncate().text_size(14).font_semibold().child(name));
  }

  badge(t, a) {
    if (a.status === "blocked")
      return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5)
        .font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    return div().size(7).mx(3).flex_none().rounded(4).bg(t.done ?? t.dim);
  }
}
