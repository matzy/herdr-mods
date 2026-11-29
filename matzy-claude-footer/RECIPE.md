# matzy-claude-footer

For Claude Code only (other agents are untested). A footer under each terminal pane that shows what its Claude Code session reports: the session name, pull request, model and effort, how full the context is, and how much of the 5-hour and 7-day limits is used. Panes without a Claude Code session show their folder instead.

![matzy-claude-footer](preview.png)

## What you see

**As a pane header at the bottom of a pane** (30px high, the intended use): background `background`, a 1px `border` line on the side facing the terminal, 12px `muted` text, 10px side padding, 8px gap. Left to right:

1. the program's icon, 14px;
2. the pane's name (else the agent's or shell's program name, else the title): medium weight, `foreground`, at most 200px;
3. the status mark (see below);
4. **left items**, 12px apart, filling the space: the session name (semibold `foreground`, truncated), `PR #<n> <review state>`, the model with a sparkle icon, the effort (`dim`). With nothing to report, the pane's folder in `dim` instead;
5. **right items**, 14px apart: `ctx <n>%`, `5h <n>% ↻<time left>` with a clock icon, `7d <n>% ↻<time left>`;
6. while the pointer is over the footer, four buttons: split right, split down, zoom or unzoom, close (14px icons, `dim`, `hover` background).

- **Meters:** each usage value has a 44 x 5px rounded bar on a `hover` track, filled with `accent`. The icons are 13px, `dim`.
- **Usage colors:** below 50% the text is `muted` and the bar `accent`; from 50% both blend from `ansi3` towards `blocked` at 100%.
- **Review state colors:** `approved` is `done`, `changes_requested` is `blocked`, `draft` is `dim`, others `muted`. Underscores show as spaces.
- **Time left:** `<1m`, `42m`, `2h10m`, `3d4h`, rounded up. After the reset time the item reads `5h reset` or `7d reset`.
- **Narrowing** (width given to the items): effort needs 720px, model and time left 560px, bars 480px, PR 400px. In a pane header the items get the pane width minus 300px.
- **Compact header:** with less than 480px for the items, only `ctx` shows. Hovering it for 150 ms opens a card (300px wide, 12px padding, `popover` background, 8px radius) headed `CLAUDE CODE`, with model and effort, session name, PR, and one row per usage value with a 150px bar. It opens upward from a bottom footer, downward from a top header.

**As an ordinary block** (placed in the layout without pane props) it shows the focused terminal's items only: `chrome` background, 1px top border, 11.8px text, 14px side padding. **Floating**, it is 760 x 24px with no background, and draws nothing when there is nothing to report.

## How it behaves

- **Statuses** (pane header): `working` is the spinner `mods/workspace-chrome/spinner.svg` (12px, `working` color, one turn per 900 ms); `blocked` is a `Needs you` pill (18px high, `blocked` text on `blocked` at alpha 26); `done` is a 7px filled `done` dot; `idle` shows no mark.
- **Click** on the footer focuses its pane. The buttons run `pane.split` (right or down), `pane.zoom` and `pane.close` without also focusing.
- **Updates.** The data folder is watched; after a change it waits 200 ms and reads the pane's file once. Countdowns refresh every 30 seconds. While the window is hidden it stops and checks again every 5 seconds. If the folder cannot be watched, it retries every 10 seconds.
- **Which session.** Only local terminals whose agent app is `claude-code` and has a status. The file's session folders (`cwd`, `workspace.current_dir`, `workspace.project_dir`) must include the pane's folder, otherwise nothing is shown.
- A file that cannot be read or parsed keeps the previous values on screen.

## Built from

- **Layout:** the shown tab's pane frame uses the mod as its header:

  ```json
  "pane": {
    "header": { "content": { "mod": "matzy-claude-footer" }, "reveal": "always", "height": 30, "position": "bottom" }
  }
  ```

  Set `header` in the `pane` object of the block that shows `"tab": "active"`, keeping the other `pane` keys. A `header` already there (the shipped `main` uses the `pane` mod at the top) is replaced, which moves the header to the bottom. The footer draws its own icon, name, status mark and pane buttons.
- **`mods/matzy-claude-footer/main.js`**: default export `MatzyClaudeFooter extends View`. With `props()` `{ pane, terminal }` it draws a pane header; without them, a block or floating bar for the focused terminal.
- **`format.js`**: parsing, formatting, colors and narrowing, with no host imports. Tests: `format.test.mjs`.
- **`statusline.cjs`**: a Claude Code `statusLine` command, run by Node.js. It reads the session JSON on stdin and writes `~/.local/state/herdr-claude/<HC_TERMINAL_ID>.json` as `{ receivedAt, terminal, data }`, through a temp file and a rename. It prints nothing and always exits 0. At most every 10 minutes it deletes temp files older than a minute and session files older than 30 days. Input over 1 MiB or output over 512 KiB is ignored. Tests: `statusline.test.mjs`.
- **Fields read:** `session_name`, `pr.number`, `pr.review_state`, `model.display_name` (else `model.id`), `effort.level`, `context_window.used_percentage`, `rate_limits.five_hour` and `.seven_day` (`used_percentage`, `resets_at`), `cwd`, `workspace`.
- **`mod.json`**: `{ "place": "none", "title": "Claude footer" }`: it appears only where a layout puts it.
- **Art:** `icons/clock.svg`, `icons/sparkle.svg`. From shipped mods: `mods/workspace-chrome/spinner.svg` and `mods/pane/` `split-right.svg`, `split-down.svg`, `zoom.svg`, `unzoom.svg`, `close.svg`.
- **Functions used:** from `herdr`: `focused`, `panes`, `agents`, `theme`, `home`, `readTextFile`, `watchFolder`, `window`, `checking`, `placement`, `props`, `run`, `layout`. From `gpui-base`: `h_flex`, `v_flex`, `HoverCard`.

## Watch out

- **Copying the folder shows nothing.** `mod.json` says `"place": "none"`, so the footer appears only after the layout's `pane.header` names it (see Built from). Shipped layouts (`main`, `terminals`, `win98`) are read-only: use the person's own layout if they have one, else ask and clone the shown one (`herdr-app do layout.clone '{"name":"main","as":"my-main"}'`) and edit the clone.
- **It reads files outside its own folder:** `~/.local/state/herdr-claude/`. The mod itself writes nothing, runs no program and uses no network. `statusline.cjs`, run by Claude Code, writes and cleans that folder. The files hold the whole JSON Claude Code sends.
- **Setup is required.** Install Node.js and set this in `~/.claude/settings.json`, with the real home folder. It replaces any `statusLine` already there, so ask first.

  ```json
  "statusLine": { "type": "command", "command": "node \"C:/Users/<you>/.config/herdr-app/mods/matzy-claude-footer/statusline.cjs\"" }
  ```

  On macOS or Linux use `/Users/<you>/…` or `/home/<you>/…`.
- The command prints nothing, so Claude Code's own status line stays empty.
- A Claude Code started from another terminal can inherit that terminal's `HC_TERMINAL_ID`; its pane's footer then stays empty.
- A new session in the same terminal and folder shows the previous values until its first statusLine run.
- The terminal shown by `terminal.show` is not followed.
- Remote (`machine/…`) terminals show no session values.
- The folder is shortened to `~` only when it starts with the home folder followed by `/`; a path written with `\` stays in full.
- `herdr-app check mods/matzy-claude-footer` draws the block form with sample data. It does not draw the pane header or load the icons on screen.

## Done when

- `herdr-app check mods/matzy-claude-footer` passes.
- `node --test format.test.mjs statusline.test.mjs` passes in the mod folder.
- After a Claude Code session in a pane answers once, its footer shows the model and `ctx`.
- A shell pane shows its program name and folder.
- Narrowing the pane leaves only `ctx`, and hovering it opens the card.
- Pointing at the footer shows the four pane buttons, and each does its action.
