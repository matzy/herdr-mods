// A bar for the layout (place "none"): what the focused Claude Code session
// reports through its statusLine. statusline.cjs writes one file per terminal
// to ~/.local/state/herdr-claude; this reads only the focused terminal's.
//
// Read only: nothing here writes, runs a command or opens anything.
//
// Known limits:
// - The file is keyed by the HC_TERMINAL_ID the statusLine command inherits. A
//   Claude started from another terminal can carry that terminal's id, so its own
//   pane has no file and the bar stays empty there (the file's folder check keeps
//   it from showing another session's data instead).
// - The terminal shown by `terminal.show` (focused().shown) is not followed.
// - A new session in the same terminal and folder shows the previous one's values
//   until its first statusLine run, which happens as the session starts.

import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, HoverCard } from "gpui-base";
import {
  focused, panes, agents, theme, home, readTextFile, watchFolder, window, checking, placement, props, run, layout,
} from "herdr";
import {
  SAMPLE, usageColor, isLocalTerminalId, normPath, cwdMatches, parseEntry, extract, viewModel, layoutFor,
} from "./format.js";

const TICK_MS = 30_000; // the countdowns; also the net under a watch that went quiet
const COLLECT_MS = 200; // one write is a few events: wait, then read once
const RETRY_MS = 10_000; // the folder can't be watched (yet)
const HIDDEN_MS = 5_000;
const CACHE_MAX = 32;
const CLAUDE_APP = "claude-code";

const EMPTY = { left: [], right: [] };

const FLOAT_W = 760; // the floating bar's size (wide enough for every item)
const FLOAT_H = 24;
const COMPACT_AVAIL = 480; // below this much room in a header, only ctx shows; the rest is in a hover card
const CARD_W = 300;
const HEAD_RESERVE = 300; // icon, name, status and the hover buttons of a pane header
const ICON_SIZE = 13;
const BAR_W = 44;
const BAR_H = 5;

// A tone is a theme() colour name, or `{ usage, base }`: `base` until usage
// gets high, then yellow turning red.
function colorOf(t, tone) {
  if (typeof tone === "string") return t[tone] ?? t.muted;
  return usageColor(tone.usage, { base: t[tone.base] ?? t.muted, warn: t.ansi3 ?? t.muted, hot: t.blocked ?? t.muted });
}

// A small track with a fill, like a progress bar.
function meter(t, bar, width = BAR_W) {
  const fill = Math.round((width * Math.min(100, Math.max(0, bar.pct))) / 100);
  return div()
    .w(width)
    .h(BAR_H)
    .flex_none()
    .rounded(BAR_H / 2)
    .overflow_hidden()
    .bg(t.hover ?? t.border)
    .child(div().w(fill).h(BAR_H).rounded(BAR_H / 2).bg(colorOf(t, bar.tone)));
}

// The shown tab's pane frame (as the shipped `pane` header finds it): its
// header.position says which edge the header is on, so the divider faces the terminal.
function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter((c) => !c.hidden);
    children = [visible.find((c) => c.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

// The hover card of a narrow header: everything the session reports, one row each.
function detailCard(t, full) {
  const label = (it) => it.parts[0].text.trim();
  const byId = (id) => full.left.find((it) => it.id === id);
  const head = [byId("model")?.parts[0].text, byId("effort")?.parts[0].text].filter(Boolean).join("  ");
  const meta = [byId("topic")?.parts[0].text, byId("pr")?.parts.map((p) => p.text).join("")].filter(Boolean);
  const row = (it) =>
    h_flex()
      .id(`cb-card-${it.id}`)
      .gap(10)
      .items_center()
      .child(div().w(26).flex_none().text_color(t.dim).child(label(it)))
      .when(Boolean(it.bar), (el) => el.child(meter(t, it.bar, 150)))
      .child(div().flex_none().text_color(colorOf(t, it.parts[1]?.tone)).child(it.parts[1]?.text ?? ""))
      .when(Boolean(it.parts[2]), (el) => el.child(div().flex_none().text_color(t.dim).child(it.parts[2].text.trim())));
  return v_flex()
    .w(CARD_W)
    .p(12)
    .gap(8)
    .bg(t.popover ?? t.surface)
    .border(1)
    .border_color(t.border)
    .rounded(8)
    .text_size(12)
    .text_color(t.muted)
    .child(div().text_size(10.5).font_semibold().text_color(t.dim).child("CLAUDE CODE"))
    .when(Boolean(head), (el) => el.child(div().font_semibold().text_color(t.foreground).child(head)))
    .children(meta.map((m, i) => div().id(`cb-meta-${i}`).truncate().text_color(t.muted).child(m)))
    .children(full.right.map(row));
}

// One item of the view model: `[icon] [label] [bar] value`, or the growing topic.
function barItem(t, it) {
  if (it.grow) {
    return div()
      .id(`cb-${it.id}`)
      .flex_1()
      .min_w(0)
      .truncate()
      .font_semibold()
      .text_color(colorOf(t, it.parts[0].tone))
      .child(it.parts[0].text);
  }
  const text = (p) => div().text_color(colorOf(t, p.tone)).child(p.text);
  // A label is the first part, drawn before the bar.
  const labelled = it.bar && it.label;
  const parts = labelled ? it.parts.slice(1) : it.parts;
  return h_flex()
    .id(`cb-${it.id}`)
    .flex_none()
    .items_center()
    .gap(5)
    .whitespace_nowrap()
    .when(Boolean(it.icon), (el) =>
      el.child(svg(`mods/matzy-claude-footer/icons/${it.icon}.svg`).size(ICON_SIZE).flex_none().text_color(t.dim)),
    )
    .when(Boolean(labelled), (el) => el.child(text(it.parts[0])))
    .when(Boolean(it.bar), (el) => el.child(meter(t, it.bar)))
    .child(h_flex().items_center().children(parts.map(text)));
}

function headerIcon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function shortFolder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

// As a pane header (the layout's pane.header, position "bottom"), the app gives
// each copy props { pane, terminal }: it shows that pane's own session, next to
// the program's name and the pane buttons the shipped `pane` header has.
export default class MatzyClaudeFooter extends View {
  init(props, cx) {
    this.closed = false;
    this.cache = new Map(); // terminal -> { sig, model, cwds, absent }
    this.want = null; // { term, cwd } as of the last render
    this.wantKey = "";
    this.pending = false; // someone asked for a (re)read
    this.loading = false; // a read loop is running
    this.dirty = false;
    this.width = 0;
    this.reserve = 0; // header mode: width spent on the name and buttons
    this.hovered = false;
    this.drawnSig = "";
    this.tickTask = null;
    this.loopTask = null;
    this.watch = null;
    if (checking()) return; // a check only looks at render
    this.dir = `${home()}/.local/state/herdr-claude`;
    this.startTick(cx);
    this.loopTask = cx.spawn((cx) => this.follow(cx));
  }

  // Order matters: `closed` first, so the cancelled watch's [] reads as "stop".
  close() {
    this.closed = true;
    this.watch?.cancel();
    this.tickTask?.cancel();
    this.loopTask?.cancel();
    this.cache.clear();
  }

  startTick(cx) {
    this.tickTask = cx.timer.every(TICK_MS, (cx) => this.tick(cx));
  }

  tick(cx) {
    if (this.closed) return;
    if (window()?.visible === false) {
      this.tickTask?.cancel();
      this.tickTask = null;
      this.dirty = true; // render restarts it
      return;
    }
    this.request(cx);
    if (JSON.stringify(this.view(Date.now())) !== this.drawnSig) cx.notify();
  }

  // Watch the folder, and re-read the focused file when anything in it changes.
  // The watch is armed before the read, so a write in between is not lost.
  async follow(cx) {
    for (;;) {
      if (this.closed) return;
      let ok = true;
      try {
        if (window()?.visible === false) {
          this.dirty = true;
          await cx.sleep(HIDDEN_MS);
          continue;
        }
        try {
          this.watch = watchFolder(this.dir);
        } catch {
          this.watch = null;
          ok = false;
        }
        this.request(cx);
        if (this.watch) {
          try {
            ok = (await this.watch).length > 0; // [] is a cancel or a reclaimed watch
          } catch {
            ok = false;
          }
          this.watch = null;
        }
        if (this.closed) return;
        await cx.sleep(ok ? COLLECT_MS : RETRY_MS);
      } catch {
        // A reloaded script's cx throws on use: that is the end of this loop.
        if (this.closed) return;
        try {
          await cx.sleep(RETRY_MS);
        } catch {
          return;
        }
      }
    }
  }

  // One read at a time; asks that arrive meanwhile are folded into one more round.
  request(cx) {
    this.pending = true;
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      let changed = false;
      let lastTerm = null;
      try {
        while (this.pending && !this.closed) {
          this.pending = false;
          const w = this.want;
          if (!w) break;
          let text = null;
          let failed = false;
          try {
            text = await readTextFile(`${this.dir}/${w.term}.json`);
          } catch {
            failed = true;
          }
          if (this.closed) return;
          const entry = failed ? null : parseEntry(text);
          // Only a file that is really missing means "no data". A read that failed,
          // or text that doesn't parse, keeps what is on screen: the next change in
          // the folder, or the tick, reads it again.
          if (failed || (text !== null && !entry)) continue;
          const model = entry ? extract(entry) : null;
          const cwds = entry
            ? [entry.data.cwd, entry.data.workspace?.current_dir, entry.data.workspace?.project_dir]
            : [];
          const sig = JSON.stringify([model, cwds]);
          if (this.cache.get(w.term)?.sig !== sig) {
            this.cache.delete(w.term);
            this.cache.set(w.term, { sig, model, cwds, absent: !model });
            if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value);
            changed = true;
          }
          lastTerm = w.term;
        }
      } finally {
        this.loading = false;
      }
      // Only a change to what is on screen is worth a redraw: a working Claude
      // rewrites the file every few seconds with the same text.
      if (changed && !this.closed && lastTerm === this.want?.term) cx.notify();
    });
  }

  // The focused terminal, when it is a local Claude Code one. It has to be in
  // agents() (terminals whose program reports a status): a Claude that has exited
  // leaves `app` as "claude-code" on the shell, but with no status.
  target() {
    const f = focused();
    const term = f?.terminal;
    if (!isLocalTerminalId(term)) return null;
    return this.targetFor(term, f.cwd ?? panes().find((p) => p.terminal === term)?.cwd ?? null);
  }

  targetFor(term, cwd) {
    if (!isLocalTerminalId(term)) return null;
    if (agents().find((a) => a.address === term)?.app !== CLAUDE_APP) return null;
    return { term, cwd: cwd ?? null };
  }

  // The width the items get: a header spends part of its pane on the name and buttons.
  avail(width) {
    return width > 0 ? Math.max(1, width - this.reserve) : width;
  }

  // The file's session must have started in this pane's folder, or the
  // terminal id was reused by another session.
  view(now, width = this.avail(this.width)) {
    const w = this.want;
    if (!w) return EMPTY;
    const e = this.cache.get(w.term);
    if (!e?.model) return EMPTY;
    if (!cwdMatches(w.cwd, { cwd: e.cwds[0], workspace: { current_dir: e.cwds[1], project_dir: e.cwds[2] } })) {
      return EMPTY;
    }
    return viewModel(e.model, now, width);
  }

  // The pane header: `[icon] name [status]  folder-or-session ... stats  [buttons on hover]`.
  renderHeader(t, cx, { pane, terminal }) {
    const root = h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .bg(t.background)
      .when(paneFrame(layout())?.header?.position !== "top", (el) => el.border_t(1))
      .when(paneFrame(layout())?.header?.position === "top", (el) => el.border_b(1))
      .border_color(t.border)
      .text_size(12)
      .text_color(t.muted)
      .overflow_hidden()
      .on_hover((hovered, cx) => {
        this.hovered = hovered;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane }))
      .on_size_change((size, cx) => {
        const narrower =
          JSON.stringify(layoutFor(this.avail(size.width))) !== JSON.stringify(layoutFor(this.avail(this.width)));
        this.width = size.width;
        if (narrower) cx.notify();
      });
    const p = panes().find((x) => x.pane === pane);
    if (!p) return root;
    this.reserve = HEAD_RESERVE;
    this.want = this.targetFor(terminal, p.cwd);
    this.sync(cx);
    const now = Date.now();
    const compact = this.width > 0 && this.avail(this.width) < COMPACT_AVAIL;
    let vm = this.view(now, compact ? Infinity : undefined);
    this.drawnSig = JSON.stringify(this.view(now)); // what tick() compares against
    const full = vm;
    if (compact) vm = { left: [], right: vm.right.slice(0, 1) }; // ctx only
    const onTop = paneFrame(layout())?.header?.position === "top";
    const name =
      p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const pic = headerIcon(p.program, 14, t.dim);
    const st = p.status;
    const button = (id, icon, command, args) =>
      div()
        .id(`${id}-${pane}`)
        .p(3)
        .rounded(4)
        .text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run(command, args);
        })
        .child(svg(`mods/pane/${icon}.svg`).size(14));
    const hasBar = vm.left.length > 0 || vm.right.length > 0;
    return root
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_none().truncate().max_w(200).font_medium().text_color(t.foreground).child(name))
      .when(st === "working", (el) =>
        el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)),
      )
      .when(st === "blocked", (el) =>
        el.child(
          div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26")
            .text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you"),
        ),
      )
      .when(st === "done", (el) => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(!hasBar, (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(shortFolder(p.cwd))))
      .when(hasBar, (el) =>
        el
          .child(h_flex().flex_1().min_w(0).gap(12).items_center().overflow_hidden().children(vm.left.map((it) => barItem(t, it))))
          .child(
            compact
              ? HoverCard.new(`cb-hc-${pane}`)
                  .anchor(onTop ? "top_right" : "bottom_right")
                  .open_delay(150)
                  .trigger(h_flex().id(`cb-trig-${pane}`).flex_none().items_center().children(vm.right.map((it) => barItem(t, it))))
                  .content(detailCard(t, full))
              : h_flex().flex_none().gap(14).items_center().children(vm.right.map((it) => barItem(t, it))),
          ),
      )
      .when(this.hovered, (el) =>
        el
          .child(button("ph-r", "split-right", "pane.split", { direction: "right", pane }))
          .child(button("ph-d", "split-down", "pane.split", { direction: "down", pane }))
          .child(button("ph-z", p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
          .child(button("ph-x", "close", "pane.close", { pane })),
      );
  }

  render(cx) {
    const t = theme();
    const head = checking() ? null : props();
    if (head?.pane) return this.renderHeader(t, cx, head);
    // Floating: Herdr draws the frame and sizes the block to its content, so the
    // bar needs a fixed size and no background or border of its own.
    const floating = !checking() && placement() !== null;
    const root = h_flex()
      .id("matzy-claude-footer")
      .px(14)
      .gap(16)
      .items_center()
      .text_size(11.8)
      .text_color(t.muted)
      .overflow_hidden()
      .when(floating, (el) => el.w(FLOAT_W).h(FLOAT_H))
      .when(!floating, (el) =>
        el.size_full().bg(t.chrome).border_t(1).border_color(t.border),
      )
      .on_size_change((size, cx) => {
        const narrower = JSON.stringify(layoutFor(size.width)) !== JSON.stringify(layoutFor(this.width));
        this.width = size.width;
        if (narrower) cx.notify();
      });
    try {
      let vm;
      if (checking()) {
        vm = viewModel(SAMPLE, Date.now(), 900); // run the whole element chain once
      } else {
        this.want = this.target();
        this.sync(cx);
        vm = this.view(Date.now());
      }
      this.drawnSig = JSON.stringify(vm);
      if (!vm.left.length && !vm.right.length) return floating ? div() : root; // nothing to show: hide the floating block
      const item = (it) => barItem(t, it);
      return root
        .child(h_flex().flex_1().min_w(0).gap(12).items_center().overflow_hidden().children(vm.left.map(item)))
        .child(h_flex().flex_none().gap(14).items_center().children(vm.right.map(item)));
    } catch {
      return root; // a bar that fails draws nothing rather than an error
    }
  }

  // After a render: start the read for a newly focused terminal, and wake
  // whatever went to sleep while the window was hidden.
  sync(cx) {
    if (checking() || this.closed) return;
    const key = this.want?.term ?? "";
    const visible = window()?.visible !== false;
    try {
      if (visible && !this.tickTask) this.startTick(cx);
      if (key && (key !== this.wantKey || (visible && this.dirty))) {
        this.dirty = false;
        this.request(cx);
      }
    } catch {
      /* the tick and the watch still pick it up */
    }
    this.wantKey = key;
  }
}
