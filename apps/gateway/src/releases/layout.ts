import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Track } from "@open-bot/contracts";

/**
 * Where releases live on the gateway's machine (docs/development.md, "Stable and Nightly"):
 *
 *   <dataDir>/releases/0.3.85/     a checkout of that version, installed and built
 *   <dataDir>/releases/nightly     → the newest version that passed the checks
 *   <dataDir>/releases/stable      → the one last made Stable
 *   <dataDir>/releases/current     → the one the gateway runs from
 *   <dataDir>/releases/track.json  what was picked in Settings → About (the gateway writes it)
 *   <dataDir>/releases/state.json  how moving there is going (cli.ts writes it)
 *
 * Every app gets the newest build that isn't newer than the running gateway, whichever track that
 * is. So the gateway always goes first, and an app never meets a gateway older than itself for long.
 */
export const releasesDir = (dataDir: string) => NodePath.join(dataDir, "releases");
export type Pointer = Track | "current";

/** Written last when a release is made: without it, it's half done. */
export const READY = ".release-ready";
/** Tries a release on a copy of the data. Releases from before it can't be moved to. */
export const TRIAL = "apps/gateway/src/releases/trial.ts";

export const compareVersions = (a: string, b: string): number => {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

/** The newest of `versions` that isn't newer than `running`: what a gateway on it offers its apps. */
export const newestFor = (versions: Iterable<string>, running: string): string | undefined =>
  [...versions]
    .filter((v) => compareVersions(v, running) <= 0)
    .sort(compareVersions)
    .at(-1);

/** When nightlies are made (local time): bots and people are quiet, so nobody waits for a restart. */
const NIGHTLY_HOUR = 4;

/** One a day: due when the hour has come round since the last time. */
export const nightlyDue = (last: number, now: number): boolean => {
  const hour = new Date(now);
  if (hour.getHours() < NIGHTLY_HOUR) hour.setDate(hour.getDate() - 1);
  hour.setHours(NIGHTLY_HOUR, 0, 0, 0);
  return last < hour.getTime();
};

/** The version a pointer is on. */
export const versionAt = (dataDir: string, pointer: Pointer): string | null => {
  try {
    return NodePath.basename(NodeFS.readlinkSync(NodePath.join(releasesDir(dataDir), pointer)));
  } catch {
    return null;
  }
};

/** Moves a pointer in one step, so nothing ever finds it missing. */
export const point = (dataDir: string, pointer: Pointer, version: string) => {
  const next = NodePath.join(releasesDir(dataDir), `.${pointer}-next`);
  NodeFS.rmSync(next, { force: true });
  NodeFS.symlinkSync(version, next);
  NodeFS.renameSync(next, NodePath.join(releasesDir(dataDir), pointer));
};

export const releaseDir = (dataDir: string, version: string) =>
  NodePath.join(releasesDir(dataDir), version);
export const isReady = (dataDir: string, version: string) =>
  NodeFS.existsSync(NodePath.join(releaseDir(dataDir, version), READY));
export const canMoveTo = (dataDir: string, version: string) =>
  isReady(dataDir, version) &&
  NodeFS.existsSync(NodePath.join(releaseDir(dataDir, version), TRIAL));

/** Every finished release here. */
export const releases = (dataDir: string): ReadonlyArray<string> =>
  list(releasesDir(dataDir)).filter(
    (name) => /^\d+\.\d+\.\d+$/.test(name) && isReady(dataDir, name),
  );

const readJson = (file: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(NodeFS.readFileSync(file, "utf8"));
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const writeJson = (file: string, value: unknown) => {
  NodeFS.writeFileSync(`${file}.next`, `${JSON.stringify(value)}\n`);
  NodeFS.renameSync(`${file}.next`, file);
};
export const list = (dir: string): ReadonlyArray<string> => {
  try {
    return NodeFS.readdirSync(dir);
  } catch {
    return [];
  }
};

export const readTrack = (dataDir: string): Track =>
  readJson(NodePath.join(releasesDir(dataDir), "track.json")).track === "nightly"
    ? "nightly"
    : "stable";
export const writeTrack = (dataDir: string, track: Track) =>
  writeJson(NodePath.join(releasesDir(dataDir), "track.json"), { track });

export interface State {
  /** The track the gateway is on, as opposed to the one that was picked. */
  readonly track: Track | null;
  /** When it last changed tracks. Phones only take what's dated after what they have (appUpdates.ts). */
  readonly movedAt: number;
  readonly moving: { readonly to: string; readonly waitingFor: ReadonlyArray<string> } | null;
  readonly problem: string | null;
  /** The version that didn't work, not to be tried over and over. */
  readonly failed: string | null;
  /** When it last looked for a nightly to make (also when there was nothing new). */
  readonly lookedAt: number;
}
export const readState = (dataDir: string): State => {
  const raw = readJson(NodePath.join(releasesDir(dataDir), "state.json"));
  const moving = raw.moving as State["moving"] | undefined;
  return {
    track: raw.track === "stable" || raw.track === "nightly" ? raw.track : null,
    movedAt: typeof raw.movedAt === "number" ? raw.movedAt : 0,
    moving:
      typeof moving?.to === "string"
        ? { to: moving.to, waitingFor: (moving.waitingFor ?? []).map(String) }
        : null,
    problem: typeof raw.problem === "string" ? raw.problem : null,
    failed: typeof raw.failed === "string" ? raw.failed : null,
    lookedAt: typeof raw.lookedAt === "number" ? raw.lookedAt : 0,
  };
};
export const writeState = (dataDir: string, patch: Partial<State>) =>
  writeJson(NodePath.join(releasesDir(dataDir), "state.json"), { ...readState(dataDir), ...patch });

// ── the apps' builds ─────────────────────────────────────────────────────────
export const APPS = {
  /** `latest.yml` is what electron-updater asks for; each build's own is kept beside it. */
  win: { feed: "latest.yml", own: (v: string) => `Open-Bot-Setup-${v}.yml` },
  mac: { feed: "latest-mac.yml", own: (v: string) => `Open-Bot-${v}.yml` },
} as const;
export type DesktopOs = keyof typeof APPS;

export const desktopDir = (dataDir: string, os: DesktopOs) =>
  NodePath.join(dataDir, "downloads/desktop", os);

export const desktopBuilds = (dataDir: string, os: DesktopOs): ReadonlyArray<string> =>
  list(desktopDir(dataDir, os)).flatMap((file) => {
    const version = /(\d+\.\d+\.\d+)\.yml$/.exec(file)?.[1];
    return version && file === APPS[os].own(version) ? [version] : [];
  });

/** The feed a gateway on `running` gives a desktop app, or null when there's no build for it. */
export const desktopFeed = (dataDir: string, os: DesktopOs, running: string): string | null => {
  const version = newestFor(desktopBuilds(dataDir, os), running);
  return version ? NodePath.join(desktopDir(dataDir, os), APPS[os].own(version)) : null;
};

/** The version a phone update was made from. Ones from before this was kept count as old. */
export const phoneVersion = (updateDir: string): string => {
  try {
    return NodeFS.readFileSync(NodePath.join(updateDir, "version"), "utf8").trim();
  } catch {
    return "0.0.0";
  }
};

/** Phone updates for a runtime version, oldest first: directory names are publish times (ms). */
export const phoneUpdates = (
  dataDir: string,
  runtimeVersion: string,
): ReadonlyArray<{ readonly name: string; readonly version: string }> => {
  const dir = NodePath.join(dataDir, "app-updates", runtimeVersion);
  return list(dir)
    .filter((n) => /^\d+$/.test(n) && NodeFS.existsSync(NodePath.join(dir, n, "metadata.json")))
    .sort((a, b) => Number(a) - Number(b))
    .map((name) => ({ name, version: phoneVersion(NodePath.join(dir, name)) }));
};

/** The phone update a gateway on `running` gives out. */
export const phoneUpdateFor = (
  dataDir: string,
  runtimeVersion: string,
  running: string,
): string | null =>
  phoneUpdates(dataDir, runtimeVersion).findLast((u) => compareVersions(u.version, running) <= 0)
    ?.name ?? null;

// ── tidying up ───────────────────────────────────────────────────────────────
const KEEP = 3;

/** Which `versions` to keep: the newest few, and whatever a gateway in use would offer. */
export const keepFor = (
  versions: ReadonlyArray<string>,
  inUse: ReadonlyArray<string>,
): ReadonlySet<string> =>
  new Set([
    ...[...versions].sort(compareVersions).slice(-KEEP),
    ...inUse.flatMap((running) => newestFor(versions, running) ?? []),
  ]);

/** The versions that have to keep working: what the pointers are on. */
export const inUse = (dataDir: string): ReadonlyArray<string> =>
  (["current", "stable", "nightly"] as const).flatMap((p) => versionAt(dataDir, p) ?? []);

/** Removes phone updates no gateway in use would give out, but for the newest few. */
export const prunePhone = (dataDir: string) => {
  const root = NodePath.join(dataDir, "app-updates");
  for (const runtime of list(root).filter((name) => /^\d/.test(name))) {
    const all = phoneUpdates(dataDir, runtime);
    const keep = new Set([
      ...all.slice(-KEEP).map((u) => u.name),
      ...inUse(dataDir).map((running) => phoneUpdateFor(dataDir, runtime, running)),
    ]);
    for (const { name } of all)
      if (!keep.has(name))
        NodeFS.rmSync(NodePath.join(root, runtime, name), { recursive: true, force: true });
  }
};
