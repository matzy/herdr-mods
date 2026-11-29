// Which repository a worktree space belongs to. No host imports, so node can test it.
// A "checkout" is { top, common }: git's --show-toplevel and --git-common-dir, both absolute.

// Windows paths come as `D:\p\x` or `d:/p/x/`; compare them alike.
export function normPath(p) {
  if (typeof p !== "string" || !p) return "";
  let s = p.replace(/\\/g, "/");
  while (s.length > 1 && s.endsWith("/")) s = s.slice(0, -1);
  return /^[A-Za-z]:/.test(s) || s.startsWith("//") ? s.toLowerCase() : s;
}

// Where a space is: its first terminal's live folder, else where it was made.
export function spaceFolder(space, panes) {
  const tabs = new Set((space.tabs ?? []).map((tab) => tab.id));
  return panes.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || space.folder;
}

// A main checkout's git folder is its own .git; a worktree's is somewhere else.
export const isLinked = (c) => normPath(c.common) !== `${normPath(c.top)}/.git`;

// The folder a main checkout would be in; null for a bare repository.
export const mainRoot = (common) => (/[\\/]\.git[\\/]?$/.test(common) ? common.replace(/[\\/]\.git[\\/]?$/, "") : null);

export function isUnder(path, root) {
  const p = normPath(path);
  const r = normPath(root);
  return Boolean(p && r) && (p === r || p.startsWith(`${r}/`));
}

// The folder holding .git, a bare repository's own name, or the folder holding a hidden .bare.
export function repoName(common) {
  const parts = common.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  const last = parts.pop();
  return last === ".git" || last === ".bare" ? parts.pop() : last.replace(/\.git$/, "");
}

// The name of the first space that has the repository's main checkout, else the repository's name.
// `others`: [{ name, checkout }] for other spaces on the same machine.
export function parentLabel(checkout, others) {
  const repo = normPath(checkout.common);
  const main = others.find((o) => o.checkout && !isLinked(o.checkout) && normPath(o.checkout.common) === repo);
  return main?.name || repoName(checkout.common);
}
