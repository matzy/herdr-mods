// Claude Code statusLine command for matzy-claude-footer.
//
// Claude Code runs this after (almost) every assistant message, with its JSON on
// stdin. It is debounced to 300ms and may be cancelled while it runs, so it is
// short and a kill at any point leaves the previous file whole: the data goes to
// a temp file first and is renamed over the real one.
//
// Writes ~/.local/state/herdr-claude/<HC_TERMINAL_ID>.json as
// { receivedAt, terminal, data }. Prints nothing and always exits 0.

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_STDIN = 1024 * 1024;
const MAX_FILE = 512 * 1024;
const HARD_TIMEOUT_MS = 2000;
const RENAME_RETRY_MS = [5, 10, 20, 40]; // Windows: a scanner can hold the target for a moment.
const TMP_MAX_AGE_MS = 60 * 1000; // Longer than HARD_TIMEOUT_MS, so a live writer's temp file is safe.
const JSON_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const SWEEP_EVERY_MS = 10 * 60 * 1000;
const SWEEP_MAX_FILES = 500;

const quit = () => process.exit(0);
process.on("uncaughtException", quit);
process.on("unhandledRejection", quit);

const sleepSync = (ms) => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    /* no sleep, retry at once */
  }
};

function renameWithRetry(from, to) {
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(from, to);
      return true;
    } catch (e) {
      const transient = e && (e.code === "EPERM" || e.code === "EACCES" || e.code === "EBUSY");
      if (!transient || i >= RENAME_RETRY_MS.length) return false;
      sleepSync(RENAME_RETRY_MS[i]);
    }
  }
}

// Once per SWEEP_EVERY_MS: temp files left by a killed run, and sessions that
// have been gone for a month. The marker is touched first, so a kill during the
// sweep doesn't make every later run retry it.
function sweep(dir) {
  const marker = path.join(dir, ".sweep");
  const now = Date.now();
  try {
    if (now - fs.statSync(marker).mtimeMs < SWEEP_EVERY_MS) return;
  } catch {
    /* no marker yet */
  }
  try {
    fs.writeFileSync(marker, String(now));
  } catch {
    return;
  }
  let names;
  try {
    names = fs.readdirSync(dir).slice(0, SWEEP_MAX_FILES);
  } catch {
    return;
  }
  for (const name of names) {
    try {
      const file = path.join(dir, name);
      const age = now - fs.statSync(file).mtimeMs;
      if ((name.endsWith(".tmp") && age > TMP_MAX_AGE_MS) || (name.endsWith(".json") && age > JSON_MAX_AGE_MS)) {
        fs.unlinkSync(file);
      }
    } catch {
      /* gone already, or busy: next time */
    }
  }
}

function write(raw) {
  const terminal = process.env.HC_TERMINAL_ID;
  // Outside Herdr there is no terminal, and `machine/t7` or `../x` must not become a path.
  if (!terminal || !/^[A-Za-z0-9_-]{1,64}$/.test(terminal)) return;

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return; // keep the previous file
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return;

  const body = JSON.stringify({ receivedAt: Date.now(), terminal, data });
  if (Buffer.byteLength(body) > MAX_FILE) return; // bytes: the reader's limit is in bytes

  const dir = path.join(os.homedir(), ".local", "state", "herdr-claude");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); // owner only (no effect on Windows)
  const file = path.join(dir, terminal + ".json");
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, body, { mode: 0o600 });
  if (!renameWithRetry(tmp, file)) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* nothing to clean */
    }
  }
  sweep(dir);
}

function main() {
  if (process.stdin.isTTY) return quit(); // started by hand
  setTimeout(quit, HARD_TIMEOUT_MS).unref();

  const chunks = [];
  let size = 0;
  let over = false;
  process.stdin.on("data", (c) => {
    size += c.length;
    if (size > MAX_STDIN) over = true;
    else chunks.push(c);
  });
  process.stdin.on("error", quit);
  // Read to the end first, even when there is nothing to do with it, so Claude
  // Code never sees a broken pipe.
  process.stdin.on("end", () => {
    try {
      if (!over) write(Buffer.concat(chunks).toString("utf8"));
    } catch {
      /* nothing useful to do */
    }
    process.exitCode = 0;
    quit();
  });
}

main();
