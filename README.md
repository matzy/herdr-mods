# herdr-mods

Mods for [Herdr](https://herdr.dev).

| Mod | What it does | Keys |
|---|---|---|
| [matzy-space-switcher](matzy-space-switcher/RECIPE.md) | Alt+Tab for spaces, most recently used first | `ctrl-tab`, `ctrl-shift-tab` |
| [matzy-claude-footer](matzy-claude-footer/RECIPE.md) | A pane footer with the Claude Code session's model, context and usage limits (Claude Code only; other agents are untested) | none |
| [matzy-needs-you](matzy-needs-you/RECIPE.md) | Lists the agents waiting for you and jumps to one | `alt-n`, `alt-shift-n`, `alt-q` |

### matzy-space-switcher

![matzy-space-switcher](matzy-space-switcher/preview.png)

### matzy-claude-footer

![matzy-claude-footer](matzy-claude-footer/preview.png)

### matzy-needs-you

![matzy-needs-you](matzy-needs-you/preview.png)

## Layout

Each mod has its own folder:

```
<name>/
  mods/<name>/   the mod
  keys.json      the keys it expects, if any
  RECIPE.md      a brief to build it from scratch
```

## Install

Paste one of these to a coding agent:

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/matzy/herdr-mods/tree/main/matzy-space-switcher
```

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/matzy/herdr-mods/tree/main/matzy-claude-footer
```

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/matzy/herdr-mods/tree/main/matzy-needs-you
```

### By hand

1. Read the mod's `RECIPE.md`, especially **Watch out**.
2. Copy `<name>/mods/<name>/` to `mods/` in your Herdr home (`~/.config/herdr-app`, or `$HERDR_APP_HOME` when set).
3. If there is a `keys.json`, merge it into the one in your Herdr home. Do not replace your file.
4. Run `herdr-app check mods/<name>` in your Herdr home.
5. Add the layout change from `RECIPE.md` to your own layout (clone a shipped one first). Every mod here needs it.

`matzy-claude-footer` also needs Node.js and a Claude Code `statusLine` setting. See its [RECIPE.md](matzy-claude-footer/RECIPE.md).

## License

[MIT](LICENSE)
