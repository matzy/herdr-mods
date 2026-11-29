# matzy-needs-you

Hold `alt` and press `n` to list the agents waiting for you: the blocked ones first, then the finished ones, the longest waiting at the top. Each further `alt-n` steps down the list, and letting go of `alt` takes you to the highlighted agent. A quick tap of `alt-n` therefore jumps straight to the oldest agent that needs you.

![matzy-needs-you](preview.png)

## What you see

A modal dialog, centered over the window. Nothing is drawn when it is closed.

- **Size:** 700px wide. Height is `min(waiting agents, 10) * 36 + 76` px, set when it opens: ten rows at most, then the list scrolls.
- **Layout:** a vertical flex with 8px padding and a 6px gap: the scrolling list, then one hint line.
- **Row** (36px high, 10px side padding, 8px gap, 8px corner radius), left to right:
  1. a 72px column with the status badge (see below);
  2. the program's icon, 14px (a one-color icon is tinted `foreground`), when it has one;
  3. the program's name (else the agent's app, else its address): 10.5px, `dim`, at most 110px, truncated;
  4. a `dim` `-`;
  5. the space's avatar: a 16px square, 5px corner radius, filled with the space's color, with the first letter of the space name in uppercase, 10px bold white;
  6. the space name, 14px semibold. For a git worktree, `parent / ` comes before it in normal weight (see Parent name). Both together are at most 280px, each truncated;
  7. the pane's name, else the terminal's title: 12px, fills the rest, truncated.
- **Avatar color:** `shared("space.colors")` for the space id, default `ansi6`. A `#hex` value is used as is. `ansi1` `#d9649a`, `ansi2` `#3fae6a`, `ansi3` `#e3814f`, `ansi4` `#5b8def`, `ansi5` `#8b7cf6`, `ansi6` `#22a99a`; any other name is a theme key, falling back to `accent`.
- **Selected row:** background `selected`, text `foreground`. Other rows: no background, `muted` text, `hover` background under the pointer.
- **Hint line:** 11px, `dim`, 10px side padding: `Alt+N / ↑↓ / J K / P to select · release Alt to go · Esc or Alt+Q to cancel`
- **Nothing waiting:** no dialog. An info toast says `No agent needs you`, at most once while the key is held.

## How it behaves

- **Statuses.**
  - `blocked`: listed first, with a `Needs you` pill (18px high, 6px side padding, 5px radius, 10.5px semibold `blocked` text on `blocked` at alpha 26).
  - `done`: listed after the blocked ones, with a 7px filled dot in `done`.
  - `working` and `idle`: not listed.
- **Order.** Within a status, the smallest `seq` (changed longest ago) comes first; ties go by address.
- **Opening.** `alt-n` opens with the first row selected, `alt-shift-n` with the last. Presses made while the dialog is still opening are counted, up to 64.
- **Moving.** `alt-n`, `alt-down`, `alt-j` move down; `alt-shift-n`, `alt-up`, `alt-k`, `alt-p` move up. It wraps around. The selected row is scrolled into view.
- **Going.** Letting go of `alt` goes to the selected agent once `n` has been released too, or 1200 ms after the last `n` press. A click on a row goes at once. An agent in the shown panes is focused (`pane.focus`); any other is opened with `terminal.peek`.
- **No sign of `alt`.** If no event says whether `alt` is down, after 1200 ms without input it goes to the selected agent when the dialog has the keyboard, and cancels when it does not.
- **Cancelling.** `Esc` or `alt-q`. It also cancels when the window is no longer active, when no agent is waiting any more, when the selected agent stops waiting while `alt` is not known to be held, or when the chosen agent is no longer waiting at the moment of going.
- **Parent name.** Only a space in a linked git worktree has one: the name of the first other space whose folder is the repository's main checkout, else the repository's folder name. It is hidden when it equals the space name. A space's folder is its first terminal's current folder, else where it was made. The name appears once `git` has answered, which can be a moment after the dialog.
- **Live.** Every 100 ms the rows follow the agents' current states. The selection stays on the same agent.
- **Errors.** If going fails, an error toast says `Couldn't go to the agent` with the message.
- **Other keys** pressed in the dialog without `alt` do nothing and are not passed on.

## Built from

- **`mods/matzy-needs-you/main.js`**: one view class, default export `NeedsYou extends View`, with three parts:
  - the **tracker** (no `overlay` prop) is the 1px copy that stays in the layout. It takes `next`, `prev` and `cancel` from `nextCommand()` and opens the dialog with `openOverlay({ mod: "matzy-needs-you", kind: "dialog", modal: true, props: { role: "list", token, steps }, width: 700, height })`;
  - the **list** (`props().role === "list"`) draws the dialog and handles keys, `alt` release and the 100 ms tick;
  - the **stray** (an `overlay` prop without the list role, e.g. `mod.open:matzy-needs-you`) closes itself.
  The tracker and the list share only `shared("matzy-needs-you.open")` (`{ token, id, at, beat, ready, pending }`), `shared("matzy-needs-you.tracker")` (the mark of the tracker that answers) and the overlay props. A reload can leave an old tracker with a new list, so these names are a contract between versions. The list writes a heartbeat every 500 ms; a ready list silent for 1500 ms, or one not up after 1000 ms, is replaced. `next` and `prev` arriving within 30 ms of the list coming up are dropped (already counted).
- **`mods/matzy-needs-you/parents.js`**: the parent name rules, with no host imports. Paths are compared with `\` as `/` and drive paths in lowercase. A worktree is a checkout whose `--git-common-dir` is not `<--show-toplevel>/.git`.
- **`mods/matzy-needs-you/mod.json`**: `{ "place": "none", "title": "Needs you", "overlay": { "kind": "popup", "width": 1, "height": 1, "frame": "none" } }`. Herdr does not dock it: a 1px block added to the layout by hand is the tracker (see Watch out). `overlay` keeps a stray `mod.open` out of sight.
- **`keys.json`**: `global` holds `alt-n`, `alt-shift-n`, `alt-q`; `mod:matzy-needs-you` holds `alt-down`, `alt-j` (down) and `alt-up`, `alt-k`, `alt-p` (up).
- **Functions used:** from `herdr`: `props`, `agents`, `panes`, `theme`, `run`, `notify`, `shared`, `setShared`, `nextCommand`, `openOverlay`, `closeOverlay`, `checking`, `window`, `spaces`, `exec`. From `gpui-base`: `v_flex`, `h_flex`, `ScrollHandle`. From `gpui-kit`: `View`, `div`, `svg`, `image`.
- **Commands run:** `pane.focus { pane }`, `terminal.peek { terminal }`.
- **Programs run:** `git rev-parse --path-format=absolute --show-toplevel --git-common-dir`, read only, with a 3 s timeout, on the space's machine. It runs while the dialog is open, in the folder of each listed space and, for a worktree, in the folders of spaces in or under its main checkout.
- **No network, and no files read or written.**

## Watch out

- **Add the tracker block yourself.** Copying the folder shows nothing and `alt-n` does nothing until a shown layout has this block. Shipped layouts (`main`, `terminals`, `win98`) are read-only: use the person's own layout if they have one, else ask and clone the shown one (`herdr-app do layout.clone '{"name":"main","as":"my-main"}'`, which also switches to it; a clone gets no later updates). Add the block once, as the last child of the `work` column in a `main` clone (in another layout, a column that is always shown). Do not wrap the root: root-only fields such as `titlebar` stop working.

  ```json
  { "id": "matzy-needs-you-tracker", "type": "block", "size": { "px": 1 }, "content": { "mod": "matzy-needs-you" } }
  ```
- **The tracker must be in the shown layout.** After switching to another layout, add the block there too.
- **Check your keys.** Ask before replacing an `alt` binding the person already uses.
- **Parent names need git 2.31 or later** on the space's machine (`--path-format=absolute`). Without it, or outside a worktree, only the space name is shown.
- **Releasing `n` matters.** Going while `n` is still repeating would type `n` into the agent, which is why the list waits.
- `herdr-app check mods/matzy-needs-you` draws the list, with two sample rows when no agent is waiting.

## Done when

- `herdr-app check mods/matzy-needs-you` passes.
- The shown layout contains exactly one 1px block with `"mod": "matzy-needs-you"`, and `herdr-app status` shows no errors.
- With one agent blocked and one done, holding `alt` and pressing `n` shows two rows, the blocked one first and selected.
- A second `n` moves to the done row; letting go of `alt` focuses that agent.
- A quick tap of `alt-n` goes straight to the first row.
- `Esc` and `alt-q` close the dialog without moving.
- A waiting agent in a worktree space shows `<main space> / <space>`.
- With nothing waiting, `alt-n` shows the toast and no dialog.
