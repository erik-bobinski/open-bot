import * as NodeChild from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { point, READY, readState, readTrack, versionAt, writeState, writeTrack } from "./layout.ts";
import { follow } from "./move.ts";

/**
 * Real gateways, moved between two releases made from this checkout, on real data. Only systemd is
 * stood in for: `restart` ends the process and starts whatever `current` is.
 */
const root = NodePath.resolve(import.meta.dirname, "../../../..");
const OLD = "0.3.101";
const NEW = "0.3.102";
const BROKEN = "0.3.103";

let dataDir: string;
let gateway: string;
let port: number;
let process_: NodeChild.ChildProcess | null = null;
let restarts = 0;

const release = (version: string) => NodePath.join(dataDir, "releases", version);
/** This checkout's code under another version number (not a git checkout, so package.json says it). */
const makeRelease = (version: string) => {
  const dir = release(version);
  for (const part of ["apps/gateway/src", "packages/contracts/src"])
    NodeFS.cpSync(NodePath.join(root, part), NodePath.join(dir, part), { recursive: true });
  for (const part of ["apps/gateway", "packages/contracts"]) {
    NodeFS.symlinkSync(
      NodePath.join(root, part, "node_modules"),
      NodePath.join(dir, part, "node_modules"),
    );
    NodeFS.copyFileSync(
      NodePath.join(root, part, "package.json"),
      NodePath.join(dir, part, "package.json"),
    );
  }
  NodeFS.writeFileSync(
    NodePath.join(dir, "package.json"),
    JSON.stringify({ version, type: "module" }),
  );
  NodeFS.writeFileSync(NodePath.join(dir, READY), "");
};
const breakIt = (version: string, file: string, code: string) => {
  const path = NodePath.join(release(version), "apps/gateway/src", file);
  const before = NodeFS.readFileSync(path, "utf8");
  NodeFS.writeFileSync(path, code + before);
  return () => NodeFS.writeFileSync(path, before);
};

const stop = async () => {
  const running = process_;
  process_ = null;
  if (!running || running.exitCode !== null) return;
  const gone = new Promise((done) => running.once("exit", done));
  running.kill("SIGKILL");
  await gone;
};
const start = () => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("OPEN_BOT_")),
  );
  process_ = NodeChild.spawn(
    process.execPath,
    ["apps/gateway/src/bin.ts", "serve", "--port", String(port), "--data-dir", dataDir],
    { cwd: NodePath.join(dataDir, "releases/current"), env, stdio: "ignore" },
  );
};
const restart = () => {
  restarts++;
  const running = process_;
  if (running && running.exitCode === null) {
    running.once("exit", start);
    running.kill("SIGKILL");
  } else start();
};
const options = () => ({ dataDir, gateway, restart, patienceMs: 0, startMs: 15_000 });
const health = async () => (await (await fetch(`${gateway}/health`)).json()) as { version: string };
const sql = (text: string) => {
  const db = new DatabaseSync(NodePath.join(dataDir, "gateway.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(text);
  } finally {
    db.close();
  }
};
const backups = () => {
  const dir = NodePath.join(dataDir, "backups");
  return NodeFS.existsSync(dir) ? NodeFS.readdirSync(dir).length : 0;
};

beforeAll(async () => {
  dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-move-"));
  makeRelease(OLD);
  makeRelease(NEW);
  makeRelease(BROKEN);
  NodeChild.execFileSync("node", ["apps/gateway/verify/seed.ts", dataDir], { cwd: root });
  port = await new Promise<number>((done) => {
    const server = NodeNet.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as NodeNet.AddressInfo;
      server.close(() => done(port));
    });
  });
  gateway = `http://127.0.0.1:${port}`;
  point(dataDir, "stable", OLD);
  point(dataDir, "nightly", NEW);
  point(dataDir, "current", OLD);
  writeTrack(dataDir, "stable");
  writeState(dataDir, { track: "stable" });
  start();
  for (let i = 0; i < 100; i++) {
    if (
      await health().then(
        () => true,
        () => false,
      )
    )
      return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("the first gateway didn't start");
}, 60_000);
afterAll(async () => {
  await stop();
  NodeFS.rmSync(dataDir, { recursive: true, force: true });
});

// One gateway, one story: each step starts where the one before left it.
describe("following a track", () => {
  it("does nothing when it's there already", async () => {
    expect(await follow(options())).toBe(true);
    expect(restarts).toBe(0);
  });

  it("waits for a bot that's busy, and says which", async () => {
    sql("UPDATE threads SET status = 'waiting' WHERE rowid = (SELECT min(rowid) FROM threads)");
    writeTrack(dataDir, "nightly");
    expect(await follow(options())).toBe(false);
    expect(restarts).toBe(0);
    const { moving } = readState(dataDir);
    expect(moving?.to).toBe(NEW);
    expect(moving?.waitingFor).toHaveLength(1);
    expect((await health()).version).toBe(OLD);
    sql("UPDATE threads SET status = 'idle'");
  }, 60_000);

  it("moves, with a backup from before", async () => {
    expect(await follow(options())).toBe(true);
    expect((await health()).version).toBe(NEW);
    expect(versionAt(dataDir, "current")).toBe(NEW);
    expect(backups()).toBe(1);
    const state = readState(dataDir);
    expect(state).toMatchObject({ track: "nightly", moving: null, problem: null });
    expect(state.movedAt).toBeGreaterThan(Date.now() - 60_000);
  }, 60_000);

  it("doesn't move to a version that can't run on the data, and undoes the pick", async () => {
    const mend = breakIt(OLD, "store.ts", 'throw new Error("no such column: mood");\n');
    writeTrack(dataDir, "stable");
    const before = restarts;
    await expect(follow(options())).rejects.toThrow("no such column: mood");
    expect(restarts).toBe(before); // never touched
    expect((await health()).version).toBe(NEW);
    expect(readTrack(dataDir)).toBe("nightly");
    // The undone pick runs this again. It keeps what went wrong, for Settings → About.
    expect(await follow(options())).toBe(true);
    expect(readState(dataDir).problem).toContain("no such column: mood");
    mend();
  }, 60_000);

  it("goes back when a version passes the trial but doesn't come up, and doesn't try it again", async () => {
    // Only fails on the real data dir: what no trial can see.
    breakIt(
      BROKEN,
      "bin.ts",
      `if (process.argv.includes(${JSON.stringify(dataDir)}) && process.argv.includes("serve")) process.exit(1);\n`,
    );
    // An update on the track it's on, rather than a switch.
    point(dataDir, "nightly", BROKEN);
    const before = restarts;
    await expect(follow({ ...options(), startMs: 4000 })).rejects.toThrow("is back on 0.3.102");
    expect(restarts).toBe(before + 2);
    expect((await health()).version).toBe(NEW);
    expect(await follow(options())).toBe(true);
    expect(restarts).toBe(before + 2);
    point(dataDir, "nightly", NEW);
  }, 60_000);

  it("goes back to an older version when that track is picked", async () => {
    const movedAt = readState(dataDir).movedAt;
    writeTrack(dataDir, "stable");
    expect(await follow(options())).toBe(true);
    expect((await health()).version).toBe(OLD);
    expect(readState(dataDir)).toMatchObject({ track: "stable", problem: null, failed: null });
    expect(readState(dataDir).movedAt).toBeGreaterThan(movedAt);
  }, 60_000);
});
