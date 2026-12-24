import * as NodeChild from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  canMoveTo,
  list,
  point,
  readState,
  readTrack,
  releaseDir,
  TRIAL,
  versionAt,
  writeState,
  writeTrack,
} from "./layout.ts";

/**
 * Brings the gateway to the version its track is on: tried on a copy of the data first, once no bot
 * is busy, with a backup, and back to where it was if it doesn't come up.
 */
export interface MoveOptions {
  readonly dataDir: string;
  readonly gateway: string;
  /** Stops the gateway and starts it from `current`. */
  readonly restart: () => void;
  /** How long to wait for bots to finish; after that the next run carries on waiting. */
  readonly patienceMs?: number;
  readonly startMs?: number;
}

const BACKUPS = 5;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const get = async (url: string, token?: string): Promise<Record<string, unknown> | null> => {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
    });
    return response.ok ? ((await response.json()) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** A copy of the database from before the move, to go back to by hand. The last few are kept. */
export const backUp = (dataDir: string, version: string) => {
  const dir = NodePath.join(dataDir, "backups");
  NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = NodePath.join(dir, `${Date.now()}-${version}.sqlite`);
  const db = new DatabaseSync(NodePath.join(dataDir, "gateway.sqlite"), { readOnly: true });
  db.prepare("VACUUM INTO ?").run(file);
  db.close();
  const kept = list(dir).filter((name) => /^\d+-[\d.]+\.sqlite$/.test(name));
  for (const old of [...kept].sort().slice(0, -BACKUPS))
    NodeFS.rmSync(NodePath.join(dir, old), { force: true });
  return file;
};

/** True once there's nothing left to do; false when it's still waiting for bots. */
export async function follow(o: MoveOptions): Promise<boolean> {
  const { dataDir } = o;
  const until = Date.now() + (o.patienceMs ?? 10 * 60_000);
  const token = NodeFS.readFileSync(NodePath.join(dataDir, "token"), "utf8").trim();
  let tried: string | null = null;
  for (;;) {
    // Read again each time round: the pick can change while waiting.
    const track = readTrack(dataDir);
    const before = readState(dataDir);
    const to = versionAt(dataDir, track);
    const from = versionAt(dataDir, "current");
    const switching = before.track !== null && before.track !== track;
    // Phones have to take the other track's update even when it's older (appUpdates.ts).
    const arrived = { track, moving: null, ...(switching ? { movedAt: Date.now() } : {}) };
    if (!to || to === from) {
      writeState(dataDir, arrived);
      return true;
    }
    // It didn't work and nothing has changed: trying again would only restart the gateway for nothing.
    if (to === before.failed && !switching) return true;
    const giveUp = (problem: string): never => {
      writeState(dataDir, { moving: null, problem, failed: to });
      if (switching) writeTrack(dataDir, before.track!);
      throw new Error(problem);
    };
    if (tried !== to) {
      writeState(dataDir, { moving: { to, waitingFor: [] }, problem: null });
      if (!canMoveTo(dataDir, to)) return giveUp(`${to} is from before the gateway could switch.`);
      const wrong = trial(dataDir, to);
      if (wrong) return giveUp(`Couldn't move to ${to}. ${wrong}`);
      tried = to;
      continue; // that took a moment
    }
    const answer = await get(`${o.gateway}/api/updates/busy?hold=1`, token);
    const waitingFor = (answer?.busy ?? []) as ReadonlyArray<string>;
    if (waitingFor.length) {
      writeState(dataDir, { moving: { to, waitingFor } });
      const left = until - Date.now();
      if (left <= 0) return false;
      await sleep(Math.min(5000, left));
      continue;
    }
    console.log(`Moving the gateway from ${from ?? "nothing"} to ${to}.`);
    if (from) backUp(dataDir, from);
    point(dataDir, "current", to);
    o.restart();
    if (await answers(o, to)) {
      writeState(dataDir, { ...arrived, problem: null, failed: null });
      return true;
    }
    if (!from) return giveUp(`${to} didn't start.`);
    point(dataDir, "current", from);
    o.restart();
    const back = await answers(o, from);
    return giveUp(
      `${to} didn't start, so the gateway ${back ? "is back on" : "should be back on"} ${from}.`,
    );
  }
}

/** What's wrong with running that version on this data, or null. */
const trial = (dataDir: string, version: string): string | null => {
  const run = NodeChild.spawnSync(
    process.execPath,
    [NodePath.join(releaseDir(dataDir, version), TRIAL), dataDir],
    { encoding: "utf8", timeout: 3 * 60_000 },
  );
  if (run.status === 0) return null;
  return run.stderr.trim() || run.error?.message || "it didn't work on a copy of your data.";
};

const answers = async (o: MoveOptions, version: string) => {
  const until = Date.now() + (o.startMs ?? 60_000);
  while (Date.now() < until) {
    if ((await get(`${o.gateway}/health`))?.version === version) return true;
    await sleep(250);
  }
  return false;
};
