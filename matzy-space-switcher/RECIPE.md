# matzy-space-switcher

An Alt+Tab for spaces. Press `ctrl-tab` and a list of your spaces opens, most recently used first. Keep `ctrl` down and press `tab` to walk down the list (`shift+tab` walks up); letting go of `ctrl` switches to the highlighted space. `Ctrl+Q` (`q`) cancels.

![matzy-space-switcher](preview.png)

## What you see

A modal dialog, centered over the window, dimming it. Nothing is drawn when the list is closed.

- **Size:** 560px wide. Height is `min(spaces, 10) * 36 + 76` px: ten rows at most, then the list scrolls.
- **Layout:** a vertical flex with 8px padding and a 6px gap: the scrolling list, then one hint line.
- **Row** (36px high, 10px side padding, 10px gap, 8px corner radius), left to right:
  1. an 8px round dot in the space's color: the color stored in `shared("space.colors")` for that space id (a `#hex` value, or a theme key such as `accent`), falling back to the theme's `dim`;
  2. the space name, semibold, truncated;
  3. the git branch if the space has one: 11px, `dim`, at most 140px, truncated;
  4. the folder: where the terminal that gives the branch is now (the active tab's, else the first tab's), or the space's start folder when it has no such terminal. Its last two path segments, 11px, `dim`, at most 180px, truncated. A folder under your home directory starts with `~`; a space on another machine is prefixed with `machine:`;
  5. on the first row only, a 10px dim label `current`;
  6. at the right end, the same status mark as the Agents sidebar, drawn from the space's `status` (nothing when it has none): `working` is the spinner `mods/workspace-chrome/spinner.svg` (12px, `working` color, turning once per 900ms); `blocked` is a "Needs you" pill (18px high, `blocked` text on `blocked` at alpha 26); `idle` is a 7px ring (1.5px border, `idle` color); `done` is a 7px filled dot (`done` color).
- **Selected row:** background is the theme's `selected`, text `foreground`. Other rows have no background and `muted` text.
- **Hint line:** 11px, `dim`, 10px side padding.
  - `Tab / Shift+Tab or j/k · release Ctrl to switch · Ctrl+Q to cancel`
  - in the sticky variant (see `peek` below): `Up/Down or j/k · Enter to switch · Q to cancel`

## How it behaves

- **History.** The space on screen is moved to the front of a history kept in `shared("matzy-space-switcher.mru")`: space ids, newest first, at most 64. The history starts empty. Spaces that were never visited follow the history, in their own order.
- **Opening.** `ctrl-tab` opens the list with row 2 selected (the previous space). `ctrl-shift-tab` opens it with the last row selected. With fewer than two spaces nothing opens.
- **Moving.** `tab`, `down`, `right`, `j` move down; `shift+tab`, `up`, `left`, `k` move up. It wraps around on a fresh press; a held key stops at the first and last rows (key events say whether the key is held; a command with no key event counts as held when it follows a step the same way within 150 ms). The selected row is scrolled into view.
- **Choosing.** Releasing `ctrl` switches to the highlighted space. `Enter` and `space` also switch, and so does a click on a row. `Ctrl+Q` (`q`) cancels; `Esc` is not handled (ctrl+esc is taken by Windows). Switching runs the command `space.select` with `{ "id": <space id> }`, and is skipped when the highlighted space is already the active one.
- **Releasing is detected twice.** From `on_modifiers_changed` and from `on_key_up`, whichever comes first. If neither reports `ctrl` at all, the list switches after 600 ms without any input (the same 600 ms applies to a quick tap of `ctrl-tab`, where `ctrl` is released before the list has the keyboard).
- **While open.** The list is checked every 100 ms: spaces that were closed drop out (the list cancels when fewer than two remain); it cancels when the window is no longer active; it takes the keyboard back if it lost it. After 5 lost-focus checks it stops waiting for `ctrl` and falls back to the 600 ms rule.
- **Duplicate keys.** `ctrl-tab` can reach the mod both as the bound command and as a key event. The same direction from a different source within 25 ms counts once, and a command arriving within 30 ms of the list opening is dropped (it was already counted while the list opened).
- **Commands** the mod accepts (`matzy-space-switcher.<command>`): `next`, `prev`, `peek`, `commit`, `cancel`. `peek` opens a sticky list that does not switch on `ctrl` release; it needs `Enter` or a click, and `q` cancels. Only `next` and `prev` are bound in `keys.json`.

## Built from

- **`mods/matzy-space-switcher/main.js`**: one view class, default export `MatzySpaceSwitcher extends View`, with two parts chosen by `props().overlay`:
  - the **tracker** (no `overlay` prop) is the copy that stays alive in the layout. It records the history on every render, and listens with `nextCommand()` for `next`, `prev` and `peek`; it opens the list with `openOverlay({ mod: "matzy-space-switcher", kind: "dialog", modal: true, width: 560, height })`;
  - the **switcher** (the overlay copy) draws the list and handles keys, `ctrl` release, the 100 ms check and the commit.
  Saving the mod reloads the module, but the tracker keeps running the old one while new lists are made from the new one, so module variables are NOT shared between them. They hand over data only through the overlay's props (`token`, `list`, `index`, `sticky`) and the shared record `matzy-space-switcher.open` (`{ token, id, at, beat, ready, pending }`, written by the tracker before `openOverlay`, then kept alive by the switcher's heartbeat). Only one tracker answers commands: each tracker writes a mark to shared `matzy-space-switcher.tracker` in `init`, and a tracker that no longer owns the mark steps down. The prop and record field names are a contract between versions of the file: do not rename them.
- **`mods/matzy-space-switcher/mod.json`**: `{ "place": "none", "title": "Space switcher" }`. Herdr does not dock it: a 1px block added to the layout by hand is the tracker (see Watch out). No layout file is shipped.
- **`keys.json`**: the `global` section with `ctrl-tab` → `matzy-space-switcher.next` and `ctrl-shift-tab` → `matzy-space-switcher.prev`. These replace the default `tab.next` / `tab.prev` on those two keys.
- **Functions used:** from `herdr`: `props`, `nextCommand`, `spaces`, `theme`, `shared`, `setShared`, `run`, `openOverlay`, `closeOverlay`, `checking`, `home`, `panes`, `window`. From `gpui-base`: `v_flex`, `h_flex`, `ScrollHandle`. From `gpui-kit`: `View`, `div`. The view's handlers: `on_key_down`, `on_key_up`, `on_modifiers_changed`, `on_click`; timers: `cx.timer.every(100, …)`, `cx.timer.after(300, …)` (focus the list once more).
- **No network, no `exec`, no files outside the mod folder.** The only host calls that change anything are `openOverlay`, `closeOverlay`, `setShared` (its own keys: `matzy-space-switcher.mru`, `.open`, `.tracker`) and `run("space.select")`.

## Watch out

- **`ctrl-tab` changes meaning.** Merge the two lines of `keys.json` into the person's own file; do not replace the file. `ctrl-pagedown`, `ctrl-pageup` and `alt-[` / `alt-]` still change tabs. If the person already binds `ctrl-tab` to another mod, ask before replacing it. Any other key works too: bind it to `matzy-space-switcher.next` and `matzy-space-switcher.prev`.
- **Add the tracker block yourself.** Copying the folder shows nothing and `ctrl-tab` does nothing until a shown layout has this block. Shipped layouts (`main`, `terminals`, `win98`) are read-only: use the person's own layout if they have one, else ask and clone the shown one (`herdr-app do layout.clone '{"name":"main","as":"my-main"}'`, which also switches to it; a clone gets no later updates). Add the block once, as the last child of the `work` column in a `main` clone (in another layout, a column that is always shown). Do not wrap the root: root-only fields such as `titlebar` stop working.

  ```json
  { "id": "matzy-space-switcher-tracker", "type": "block", "size": { "px": 1 }, "content": { "mod": "matzy-space-switcher" } }
  ```
- **The tracker must be in the shown layout.** The commands only reach copies that are shown, and the history is only recorded by the tracker. After switching to another layout, add the block there too.
- **Do not install it next to a mod that does the same thing** (an older copy under another name): two lists can open for one key.
- The status spinner is `mods/workspace-chrome/spinner.svg`, from a mod that ships with Herdr.
- **The history is new.** It lives under its own shared key, so a person who had another switcher starts with an empty history. Until a few spaces have been visited, the order after the current space is the order of the sidebar.
- **There is no way to read the modifier keys** from the mod, only events: that is why the 600 ms rule exists. If your Herdr sends no `ctrl` event while the list is open, it will switch 600 ms after the last input instead of waiting for `ctrl`.
- **One list at a time.** A second `ctrl-tab` while a list is open moves the selection; a list that stopped beating for 1.5 seconds is closed and replaced.
- `herdr-app check mods/matzy-space-switcher` loads the mod in a mode where `checking()` is true: it skips the tracker's work and draws the list without opening anything.
- The files Herdr writes into the mod folder (`gpui-kit.d.ts`, `jsconfig.json`) are not part of the mod.

## Done when

- `herdr-app check mods/matzy-space-switcher` passes.
- The shown layout contains exactly one block with `"mod": "matzy-space-switcher"` and `"size": { "px": 1 }`, and `herdr-app status` shows no errors.
- With `keys.json` merged, pressing `ctrl-tab` opens a 560px list whose first row says `current` and whose second row is highlighted.
- Holding `ctrl` and pressing `tab` moves the highlight down one row each time; `shift+tab` moves it up.
- Letting go of `ctrl` closes the list and the highlighted space becomes the active one.
- `Ctrl+Q` (or `q`) closes the list without switching.
- After visiting three spaces A, B, C (in that order), `ctrl-tab` lists C (current), B, A first.
- `herdr-app do matzy-space-switcher.peek` opens a list whose hint reads `Up/Down or j/k · Enter to switch · Q to cancel`; `herdr-app do matzy-space-switcher.cancel` closes it.
