// Alt+Tab for spaces. ctrl-tab (keys.json: "matzy-space-switcher.next") opens a list of spaces, most recently
// used first. Keep ctrl down and press tab to move down the list (shift+tab: up); letting go of
// ctrl switches to the chosen space. ctrl+q (q) cancels (ctrl+esc is taken by Windows).
//
// Two parts share this mod. The tracker is a 1px block in the layout that stays alive: it keeps
// the history (shared "matzy-space-switcher.mru") and opens the list. The switcher is the list itself, an overlay.
// Saving this file reloads the module, but the tracker keeps running the old one while new lists are
// made from the new one: module variables are NOT shared between them. They hand over data only
// through the overlay's props (token, list, index, sticky) and shared "matzy-space-switcher.open".
// Both shapes are a contract between versions of this file: do not rename their fields.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import {
  props, nextCommand, spaces, theme, shared, setShared, run,
  openOverlay, closeOverlay, checking, home, panes, window as appWindow,
} from "herdr";

const GRACE_MS = 600; // no ctrl seen and no input for this long: switch anyway
const REPEAT_MS = 150; // a command this soon after a step the same way is taken as key repeat
const MAX_MRU = 64;
const ROW_H = 36;
const VISIBLE = 10;

const OPEN = "matzy-space-switcher.open"; // { token, id, at, beat, ready, pending }: the list that is open
const OWNER = "matzy-space-switcher.tracker"; // mark of the tracker that handles commands (the last one to init)
const BEAT_MS = 500; // the switcher writes a heartbeat this often
const STALE_MS = 1500; // an open list without a heartbeat for this long is dead
const OPENING_MS = 1000; // a list that has not come up after this long is dead

const newToken = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const fresh = (o, now) => Boolean(o) && typeof o === "object" &&
  (o.ready ? Math.abs(now - o.beat) <= STALE_MS : Math.abs(now - o.at) <= OPENING_MS);

// Same look as the Agents sidebar's status mark (mods/agents/main.js): spinner / "Needs you" / ring / dot.
function statusIcon(t, status) {
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
  if (status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
  if (status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
  return div().size(7).mx(3).flex_none().rounded(4).bg(status === "done" ? t.done : t.dim + "00");
}

const touch = (mru, id) => [id, ...mru.filter((x) => x !== id)].slice(0, MAX_MRU);

// Most recently used first; spaces never visited follow in their own order.
function candidates(mru) {
  const all = spaces();
  const ids = new Set(all.map((s) => s.id));
  const out = mru.filter((id) => ids.has(id));
  for (const s of all) if (!out.includes(s.id)) out.push(s.id);
  return out;
}

export default class MatzySpaceSwitcher extends View {
  init(given, cx) {
    const p = props() ?? given ?? {};
    this.part = p.overlay ? new Switcher() : new Tracker();
    this.part.init(p, cx);
  }
  close() { this.part.close?.(); }
  render(cx) { return this.part.render(cx); }
}

class Tracker {
  init(_p, cx) {
    if (checking()) return;
    this.closed = false;
    this.gen = newToken();
    setShared(OWNER, this.gen);
    // A record left by a previous run: drop it without closing anything (its id may be reused).
    const o = shared(OPEN);
    if (o && !fresh(o, Date.now())) setShared(OPEN, null);
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        // A newer tracker took over (module reloaded): step down.
        if (this.closed || shared(OWNER) !== this.gen) return;
        if (command !== "next" && command !== "prev" && command !== "peek") continue;
        // One failed open must not end the loop: the key would stay dead until the mod reloads.
        try { this.start(command); } catch {}
      }
    });
  }

  close() { this.closed = true; }

  start(command) {
    const now = Date.now();
    const o = shared(OPEN);
    if (fresh(o, now)) {
      // A list is open (or opening). Presses before it is ready are counted for it.
      if (!o.ready) setShared(OPEN, { ...o, pending: (o.pending || 0) + (command === "prev" ? -1 : 1) });
      return;
    }
    // A dead one stops beating: close it and start over.
    if (o?.id != null) { try { closeOverlay(o.id); } catch {} }
    const list = candidates(shared("matzy-space-switcher.mru") ?? []);
    if (list.length < 2) { if (o) setShared(OPEN, null); return; }
    const token = newToken();
    // Written before openOverlay: the switcher may come up inside that call.
    setShared(OPEN, { token, id: null, at: now, beat: now, ready: false, pending: 0 });
    let id = null;
    try {
      id = openOverlay({
        mod: "matzy-space-switcher", kind: "dialog", modal: true,
        width: 560, height: Math.min(list.length, VISIBLE) * ROW_H + 76,
        props: { token, list, index: command === "prev" ? list.length - 1 : 1, sticky: command === "peek" },
      });
    } catch {
      if (shared(OPEN)?.token === token) setShared(OPEN, null);
      return;
    }
    // Read again before adding the id: the switcher may already have published (ready) over it.
    const cur = shared(OPEN);
    if (id != null && cur?.token === token && cur.id == null) setShared(OPEN, { ...cur, id });
  }

  render() {
    // The shown space goes to the front of the history. Written only when it changes.
    const active = spaces().find((s) => s.active)?.id;
    const mru = shared("matzy-space-switcher.mru") ?? [];
    if (!checking() && active && mru[0] !== active) setShared("matzy-space-switcher.mru", touch(mru, active));
    return div().size_full();
  }
}

class Switcher {
  init(p, cx) {
    this.id = p.overlay;
    this.token = p.token ?? newToken();
    const given = Array.isArray(p.list) && p.list.length > 0;
    this.list = given ? p.list : [];
    this.index = 0;
    this.sticky = p.sticky === true;
    this.done = false;
    this.sawCtrl = false;
    this.refocus = 0;
    this.lastStep = { dir: 0, src: "", at: 0 };
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    if (checking()) { this.list = spaces().map((s) => s.id); return; }
    if (!given) this.list = candidates(shared("matzy-space-switcher.mru") ?? []); // opened by an older tracker
    const now = Date.now();
    const o = shared(OPEN);
    if (p.token && o && o.token !== p.token && fresh(o, now)) {
      // Another list has taken its place: this one is stale.
      this.done = true;
      try { closeOverlay(this.id); } catch {}
      return;
    }
    if (this.list.length < 2) { this.finish(); return; }
    const pending = o?.token === this.token ? Number(o.pending) || 0 : 0;
    const n = this.list.length;
    const base = Number.isInteger(p.index) ? p.index : 1;
    this.index = (((base + pending) % n) + n) % n;
    this.last = this.opened = this.beatAt = now;
    this.publish(now);
    this.handle.focus();
    cx.timer.after(300, () => { if (!this.done) this.handle.focus(); });
    cx.timer.every(100, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (this.done) return;
        // Commands queued while the list was opening were counted as pending already.
        if (Date.now() - this.opened < 30) continue;
        if (command === "next") this.step(1, "cmd", cx);
        else if (command === "prev") this.step(-1, "cmd", cx);
        else if (command === "commit") this.commit(cx);
        else if (command === "cancel") this.cancel(cx);
      }
    });
  }

  publish(now) {
    setShared(OPEN, { token: this.token, id: this.id, at: this.opened, beat: now, ready: true, pending: 0 });
  }

  clearRecord() {
    try { if (shared(OPEN)?.token === this.token) setShared(OPEN, null); } catch {}
  }

  live() { return this.list.filter((id) => spaces().some((s) => s.id === id)); }

  // A fresh press wraps around; a held key stops at the first and last rows. Only key events say
  // whether the key is held, so for a command it is guessed from how soon it follows the last step.
  // ctrl-tab reaches us twice when both keys.json and the focused element see it; the same
  // direction from a different source within 25ms counts once, and the key event's answer wins.
  step(dir, src, cx, held) {
    if (this.done) return;
    const now = Date.now();
    const prev = this.lastStep;
    let from = this.index;
    if (prev.dir === dir && prev.src !== src && now - prev.at < 25) {
      if (src !== "key") return;
      from = prev.from; // the command came first and only guessed: redo its step
    }
    held ??= prev.dir === dir && now - prev.at < REPEAT_MS;
    this.lastStep = { dir, src, at: now, from };
    const n = this.list.length;
    if (!n) return;
    this.last = now; // also when stopped at an end: input still counts against GRACE_MS
    let next = from + dir;
    if (next < 0 || next >= n) next = held ? from : (next + n) % n;
    if (next === this.index) return;
    this.index = next;
    try { this.scroll.scroll_to_item(this.index); } catch {}
    cx.notify();
  }

  finish() {
    this.done = true;
    this.clearRecord();
    try { closeOverlay(this.id); } catch {}
  }

  commit(cx) {
    if (this.done) return;
    const target = this.list[this.index];
    const exists = spaces().find((s) => s.id === target);
    this.finish();
    if (exists && !exists.active) run("space.select", { id: target });
  }

  cancel() {
    if (!this.done) this.finish();
  }

  tick(cx) {
    if (this.done) return;
    const now = Date.now();
    const o = shared(OPEN);
    if (o && o.token !== this.token) return this.cancel(); // replaced by another list
    if (!o || now - this.beatAt >= BEAT_MS) { this.beatAt = now; this.publish(now); }
    // The space list may change while we are open: drop the ones that are gone.
    const live = this.live();
    if (live.length !== this.list.length) {
      const current = this.list[this.index];
      this.list = live;
      if (live.length < 2) return this.cancel();
      this.index = Math.max(0, live.indexOf(current));
      cx.notify();
    }
    if (appWindow()?.active === false) return this.cancel();
    if (!this.handle.is_focused()) {
      this.handle.focus();
      if (++this.refocus >= 5) this.sawCtrl = false;
    }
    if (!this.sticky && !this.sawCtrl && Date.now() - this.last >= GRACE_MS) this.commit(cx);
  }

  onKey(e, cx) {
    if (this.done) return;
    if (e.modifiers?.control) { this.sawCtrl = true; this.last = Date.now(); }
    const shift = Boolean(e.modifiers?.shift);
    const held = Boolean(e.is_held);
    let handled = true;
    if (e.key === "tab") this.step(shift ? -1 : 1, "key", cx, held);
    else if (e.key === "down" || e.key === "right" || e.key === "j") this.step(1, "key", cx, held);
    else if (e.key === "up" || e.key === "left" || e.key === "k") this.step(-1, "key", cx, held);
    else if (e.key === "enter" || e.key === "space") this.commit(cx);
    else if (e.key === "q") this.cancel(cx); // ctrl+esc is taken by Windows: ctrl+q cancels
    else handled = false;
    if (handled) cx.stop_propagation();
  }

  onKeyUp(e, cx) {
    if (this.done) return;
    if (e.modifiers?.control) this.sawCtrl = true;
    else if (!this.sticky) this.commit(cx);
  }

  close() {
    this.done = true;
    this.clearRecord();
    try { this.handle.release(); } catch {}
  }

  render(cx) {
    const t = theme();
    const colors = shared("space.colors") ?? {};
    const byId = new Map(spaces().map((s) => [s.id, s]));
    const rows = this.list.map((id) => byId.get(id)).filter(Boolean);
    // Rows are matched to the selection by space id, not by position: a space closed while the
    // list is open drops out of `rows` before the next tick trims `this.list`.
    const chosen = this.list[this.index];
    const h = (home() ?? "").replace(/\\/g, "/");
    let allPanes = [];
    try { allPanes = panes() ?? []; } catch {}
    const terminals = allPanes.filter((p) => p.terminal != null);
    // `s.folder` is only where new terminals start; the branch follows the terminal the space shows
    // first, so take the folder from that terminal too.
    const cwd = (s) => {
      const tab = s.tabs?.find((x) => x.active) ?? s.tabs?.[0];
      const own = terminals.filter((p) => p.tab === tab?.id);
      return (own.find((p) => p.branch === s.branch) ?? own[0])?.cwd;
    };
    const where = (s) => {
      const f = (cwd(s) || s.folder || "").replace(/\\/g, "/");
      const inHome = h && f.toLowerCase().startsWith(h.toLowerCase()) && (f.length === h.length || f[h.length] === "/");
      const short = inHome ? "~" + f.slice(h.length) : f;
      return (s.machine ? `${s.machine}:` : "") + short.split("/").slice(-2).join("/");
    };
    const dot = (s) => {
      const c = colors[s.id];
      return c ? (c.startsWith("#") ? c : t[c] ?? t.accent) : t.dim;
    };
    return v_flex().id("matzy-space-switcher").size_full().p(8).gap(6).track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_key_up((e, cx) => this.onKeyUp(e, cx))
      .on_modifiers_changed((e, cx) => {
        if (this.done) return;
        if (e.modifiers.control) { this.sawCtrl = true; this.last = Date.now(); }
        else if (!this.sticky) this.commit(cx);
      })
      .child(v_flex().id("matzy-space-switcher-list").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll).children(
        rows.map((s, i) => h_flex().id(`matzy-row-${s.id}`).h(ROW_H).flex_none().px(10).gap(10).items_center().rounded(8)
          .bg(s.id === chosen ? t.selected : "#00000000")
          .text_color(s.id === chosen ? t.foreground : t.muted)
          .on_click((_e, cx) => { this.index = this.list.indexOf(s.id); this.commit(cx); })
          .child(div().size(8).flex_none().rounded(4).bg(dot(s)))
          .child(div().flex_1().min_w(0).truncate().font_semibold().child(s.name))
          .when(Boolean(s.branch), (e) => e.child(div().max_w(140).truncate().text_size(11).text_color(t.dim).child(s.branch)))
          .child(div().max_w(180).truncate().text_size(11).text_color(t.dim).child(where(s)))
          .when(i === 0, (e) => e.child(div().text_size(10).text_color(t.dim).child("current")))
          .when(Boolean(s.status), (e) => e.child(statusIcon(t, s.status))))))
      .child(div().flex_none().px(10).text_size(11).text_color(t.dim)
        .child(this.sticky ? "Up/Down or j/k · Enter to switch · Q to cancel" : "Tab / Shift+Tab or j/k · release Ctrl to switch · Ctrl+Q to cancel"));
  }
}
