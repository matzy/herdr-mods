// Runs statusline.cjs as a real process against a throwaway home folder.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "statusline.cjs");

function tempHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "claude-footer-test-"));
  const dir = path.join(home, ".local", "state", "herdr-claude");
  return { home, dir, done: () => fs.rmSync(home, { recursive: true, force: true }) };
}

function run(home, { stdin, terminal = "t3d", killAfterMs } = {}) {
  const env = { ...process.env, USERPROFILE: home, HOME: home };
  delete env.HC_TERMINAL_ID;
  if (terminal !== null) env.HC_TERMINAL_ID = terminal;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT], { env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    child.on("close", (code, signal) => resolve({ code, signal, out, err }));
    if (killAfterMs !== undefined) {
      // A half-sent document, then the process is cancelled while still reading.
      child.stdin.write(stdin);
      setTimeout(() => child.kill(), killAfterMs);
    } else {
      child.stdin.end(stdin);
    }
  });
}

const SAMPLE = JSON.stringify({ session_id: "s1", session_name: "topic", model: { display_name: "M" } });

test("writes the file, prints nothing, exits 0", async () => {
  const t = tempHome();
  try {
    const r = await run(t.home, { stdin: SAMPLE });
    assert.equal(r.code, 0);
    assert.equal(r.out, "");
    assert.equal(r.err, "");
    const saved = JSON.parse(fs.readFileSync(path.join(t.dir, "t3d.json"), "utf8"));
    assert.equal(saved.terminal, "t3d");
    assert.equal(saved.data.session_name, "topic");
    assert.ok(Math.abs(saved.receivedAt - Date.now()) < 10_000);
    assert.deepEqual(fs.readdirSync(t.dir).filter((n) => n.endsWith(".tmp")), []);
  } finally {
    t.done();
  }
});

test("overwrites with the newest session", async () => {
  const t = tempHome();
  try {
    await run(t.home, { stdin: SAMPLE });
    await run(t.home, { stdin: JSON.stringify({ session_name: "second" }) });
    const saved = JSON.parse(fs.readFileSync(path.join(t.dir, "t3d.json"), "utf8"));
    assert.equal(saved.data.session_name, "second");
  } finally {
    t.done();
  }
});

test("writes nothing, still exits 0: bad json, empty, array, no id, bad ids", async () => {
  const t = tempHome();
  try {
    for (const c of [
      { stdin: "{oops" },
      { stdin: "" },
      { stdin: "[1]" },
      { stdin: SAMPLE, terminal: null },
      { stdin: SAMPLE, terminal: "vps/t7" },
      { stdin: SAMPLE, terminal: "../x" },
    ]) {
      const r = await run(t.home, c);
      assert.equal(r.code, 0, JSON.stringify(c));
      assert.equal(r.out, "");
      assert.equal(r.err, "");
    }
    assert.equal(fs.existsSync(path.join(t.dir, "t3d.json")), false);
    assert.equal(fs.existsSync(path.join(t.dir, "..", "x.json")), false);
  } finally {
    t.done();
  }
});

test("bad input keeps the previous file", async () => {
  const t = tempHome();
  try {
    await run(t.home, { stdin: SAMPLE });
    const before = fs.readFileSync(path.join(t.dir, "t3d.json"));
    await run(t.home, { stdin: "{oops" });
    assert.deepEqual(fs.readFileSync(path.join(t.dir, "t3d.json")), before);
  } finally {
    t.done();
  }
});

test("killed while still reading stdin: the previous file is byte-for-byte intact", async () => {
  const t = tempHome();
  try {
    await run(t.home, { stdin: SAMPLE });
    const before = fs.readFileSync(path.join(t.dir, "t3d.json"));
    const r = await run(t.home, { stdin: '{"session_name":"half', killAfterMs: 150 });
    assert.ok(r.signal || r.code !== null);
    assert.deepEqual(fs.readFileSync(path.join(t.dir, "t3d.json")), before);
  } finally {
    t.done();
  }
});

test("rename can't replace the target: no temp file left, exit 0", async () => {
  const t = tempHome();
  try {
    // A folder in the target's place: rename onto it fails (EPERM / EISDIR).
    fs.mkdirSync(path.join(t.dir, "t3d.json"), { recursive: true });
    const r = await run(t.home, { stdin: SAMPLE });
    assert.equal(r.code, 0);
    assert.equal(r.out, "");
    assert.deepEqual(fs.readdirSync(t.dir).filter((n) => n.endsWith(".tmp")), []);
  } finally {
    t.done();
  }
});

test("sweep: removes old temp files and month-old json, keeps fresh ones", async () => {
  const t = tempHome();
  try {
    fs.mkdirSync(t.dir, { recursive: true });
    const old = (name, ageMs) => {
      const f = path.join(t.dir, name);
      fs.writeFileSync(f, "{}");
      const when = new Date(Date.now() - ageMs);
      fs.utimesSync(f, when, when);
    };
    old("old.json.99.tmp", 5 * 60 * 1000);
    old("fresh.json.98.tmp", 5 * 1000);
    old("t9.json", 40 * 24 * 3600 * 1000);
    old("t8.json", 2 * 24 * 3600 * 1000);
    old(".sweep", 20 * 60 * 1000);
    await run(t.home, { stdin: SAMPLE });
    const left = fs.readdirSync(t.dir).sort();
    assert.deepEqual(left, [".sweep", "fresh.json.98.tmp", "t3d.json", "t8.json"].sort());
    // The marker was touched, so an immediate second run sweeps nothing.
    old("older.json.97.tmp", 5 * 60 * 1000);
    await run(t.home, { stdin: SAMPLE });
    assert.ok(fs.readdirSync(t.dir).includes("older.json.97.tmp"));
  } finally {
    t.done();
  }
});

test("size limit counts bytes: multi-byte text over the limit writes nothing", async () => {
  const t = tempHome();
  try {
    // 200k characters, about 600 KB in UTF-8: under 512K characters, over 512 KB.
    const big = JSON.stringify({ session_name: "あ".repeat(200_000) });
    const r = await run(t.home, { stdin: big });
    assert.equal(r.code, 0);
    assert.equal(fs.existsSync(path.join(t.dir, "t3d.json")), false);
  } finally {
    t.done();
  }
});
