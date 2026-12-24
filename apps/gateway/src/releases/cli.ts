/**
 * Releases on the gateway's machine (docs/development.md, "Stable and Nightly"):
 *
 *   node apps/gateway/src/releases/cli.ts sync               make the newest nightly, then move the
 *                                                            gateway to the version its track is on
 *   node apps/gateway/src/releases/cli.ts stable [version]   make a nightly the Stable release
 *   node apps/gateway/src/releases/cli.ts status
 *
 * `sync` is safe to run any time and does nothing when there's nothing to do; the open-bot-releases
 * timer runs it, and so does picking another track. A nightly is the newest commit on main whose
 * Checks passed on GitHub. Uses this machine's `gh` login; the apps never need one.
 *
 *   OPEN_BOT_HOME             data dir (~/.open-bot)
 *   OPEN_BOT_SERVICE          the gateway's systemd user unit (open-bot-gateway)
 *   EXPO_PUBLIC_GATEWAY_URL   the gateway's address for the phone app; without it, no phone updates
 */
import * as NodeChild from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  APPS,
  canMoveTo,
  desktopBuilds,
  desktopDir,
  inUse,
  isReady,
  keepFor,
  list,
  newestFor,
  point,
  prunePhone,
  READY,
  readState,
  readTrack,
  releaseDir,
  releases,
  releasesDir,
  versionAt,
} from "./layout.ts";
import { follow } from "./move.ts";
import { buildWindows } from "./windows.ts";

const dataDir = process.env.OPEN_BOT_HOME ?? NodePath.join(NodeOS.homedir(), ".open-bot");
const buildsDir = NodePath.join(dataDir, "builds");
/** A clone of its own; every release is a worktree of it. */
const repo = NodePath.join(buildsDir, "repo");
const checkout = NodePath.resolve(import.meta.dirname, "../../../..");
const gateway = process.env.OPEN_BOT_URL ?? "http://127.0.0.1:4773";
const service = process.env.OPEN_BOT_SERVICE ?? "open-bot-gateway";

const APP = ["packages", "pnpm-lock.yaml", "package.json"];
/** What each app is made of: a change anywhere else doesn't need a build of it. */
const MADE_OF = {
  windows: ["apps/desktop", "apps/web", ...APP],
  phone: ["apps/mobile", ...APP],
};

const capture = (cmd: string, args: ReadonlyArray<string>, cwd = repo) =>
  NodeChild.execFileSync(cmd, args, { cwd, encoding: "utf8" }).trim();
/** Runs a build step; what it prints goes to the log. */
const run = (
  cmd: string,
  args: ReadonlyArray<string>,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
) =>
  new Promise<void>((done, fail) => {
    const child = NodeChild.spawn(cmd, args, { cwd, env, stdio: ["ignore", "inherit", "inherit"] });
    child.once("error", fail);
    child.once("exit", (code) =>
      code === 0 ? done() : fail(new Error(`${cmd} ${args.join(" ")} failed (${code})`)),
    );
  });

async function sync() {
  // One part failing (GitHub is down, a build broke) doesn't keep the others from happening.
  const problems: Array<string> = [];
  const part = async (what: string, work: () => unknown) => {
    try {
      await work();
    } catch (error) {
      problems.push(`${what}: ${(error as Error).message}`);
      console.error(problems.at(-1));
    }
  };
  // What was picked first: switching tracks shouldn't wait for a build.
  await part("Moving the gateway", moveGateway);
  await part("The nightly", makeNightly);
  await part("Moving the gateway", moveGateway);
  await part("The Mac app", mirrorMac);
  await part("Tidying up", prune);
  if (problems.length) process.exitCode = 1;
}

const moveGateway = async () => {
  if (!versionAt(dataDir, "current")) return; // not set up to run from here
  const there = await follow({
    dataDir,
    gateway,
    restart: () => void capture("systemctl", ["--user", "restart", service], dataDir),
  });
  if (!there) console.log("Still waiting for bots to finish.");
};

const makeNightly = async () => {
  NodeFS.mkdirSync(releasesDir(dataDir), { recursive: true });
  if (!NodeFS.existsSync(NodePath.join(repo, ".git")))
    capture(
      "git",
      ["clone", "-q", capture("git", ["remote", "get-url", "origin"], checkout), repo],
      dataDir,
    );
  capture("git", ["fetch", "-q", "origin", "main"]);
  const passed = JSON.parse(
    capture(
      "gh",
      "run list --workflow checks.yml --branch main --event push --status success --limit 1 --json headSha".split(
        " ",
      ),
    ),
  ) as ReadonlyArray<{ headSha: string }>;
  const commit = passed[0]?.headSha;
  if (!commit) return;
  const version = versionOf(commit);
  if (isReady(dataDir, version)) {
    if (versionAt(dataDir, "nightly") === null) point(dataDir, "nightly", version);
    return;
  }
  await build(version, commit);
  point(dataDir, "nightly", version);
  console.log(`Nightly is now ${version}.`);
};

/** The same version as ../version.ts. */
const versionOf = (commit: string) => {
  const { version } = JSON.parse(capture("git", ["show", `${commit}:package.json`]));
  const count = capture("git", ["rev-list", "--count", commit]);
  return `${String(version).split(".").slice(0, 2).join(".")}.${count}`;
};

async function build(version: string, commit: string) {
  console.log(`Making ${version} (${commit.slice(0, 7)})`);
  const dir = releaseDir(dataDir, version);
  removeRelease(version); // one that was left half done
  capture("git", ["worktree", "add", "-q", "--force", "--detach", dir, commit]);
  // The desktop app is packaged from Electron's own downloads; the copy it runs with here isn't needed.
  const env = { ...process.env, ELECTRON_SKIP_BINARY_DOWNLOAD: "1", CI: "1" };
  await run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], dir, env);
  await run("pnpm", ["--filter", "@open-bot/web", "build"], dir);
  await Promise.all([
    whenChanged("windows", commit, () =>
      buildWindows(dir, version, desktopDir(dataDir, "win"), run),
    ),
    process.env.EXPO_PUBLIC_GATEWAY_URL
      ? whenChanged("phone", commit, () =>
          run("node", ["scripts/publish-update.mjs", version], NodePath.join(dir, "apps/mobile"), {
            ...process.env,
            OPEN_BOT_HOME: dataDir,
          }),
        )
      : undefined,
  ]);
  NodeFS.writeFileSync(NodePath.join(dir, READY), `${commit}\n`);
}

/** Builds an app only when something it's made of changed since the last one. */
const whenChanged = async (
  app: keyof typeof MADE_OF,
  commit: string,
  make: () => Promise<unknown>,
) => {
  const marker = NodePath.join(buildsDir, `${app}.commit`);
  const last = NodeFS.existsSync(marker) ? NodeFS.readFileSync(marker, "utf8").trim() : null;
  let changed = true;
  try {
    if (last)
      changed = capture("git", ["diff", "--name-only", last, commit, "--", ...MADE_OF[app]]) !== "";
  } catch {
    // that commit is gone (history was rewritten)
  }
  if (!changed) return;
  await make();
  NodeFS.writeFileSync(marker, `${commit}\n`);
};

const removeRelease = (version: string) => {
  const dir = releaseDir(dataDir, version);
  if (NodeFS.existsSync(dir)) NodeFS.rmSync(dir, { recursive: true, force: true });
  capture("git", ["worktree", "prune"]);
};

/**
 * Mac apps are built on GitHub, which has Macs (.github/workflows/desktop.yml). Fetches the ones the
 * gateway, Stable and Nightly offer. One can take a while: until it's there they offer the one before.
 */
const mirrorMac = () => {
  const all = macReleases();
  const have = new Set(desktopBuilds(dataDir, "mac"));
  const dir = desktopDir(dataDir, "mac");
  NodeFS.mkdirSync(dir, { recursive: true });
  for (const version of new Set(inUse(dataDir).map((running) => newestFor(all, running)))) {
    if (!version || have.has(version)) continue;
    const tmp = NodeFS.mkdtempSync(NodePath.join(dataDir, "downloads", ".mac-"));
    try {
      const patterns = ["*.dmg", "*.zip", APPS.mac.feed].flatMap((p) => ["--pattern", p]);
      capture("gh", ["release", "download", `desktop-v${version}`, "--dir", tmp, ...patterns]);
      // The feed goes last: an app never sees a version it can't fetch.
      for (const file of list(tmp).filter((f) => f !== APPS.mac.feed))
        NodeFS.renameSync(NodePath.join(tmp, file), NodePath.join(dir, file));
      NodeFS.renameSync(
        NodePath.join(tmp, APPS.mac.feed),
        NodePath.join(dir, APPS.mac.own(version)),
      );
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
    console.log(`Fetched the Mac app ${version}.`);
  }
};
const macReleases = () =>
  (
    JSON.parse(
      capture("gh", ["release", "list", "--limit", "100", "--json", "tagName,isDraft"]),
    ) as ReadonlyArray<{ tagName: string; isDraft: boolean }>
  ).flatMap((r) => (r.isDraft ? [] : (/^desktop-v([\d.]+)$/.exec(r.tagName)?.[1] ?? [])));

const prune = () => {
  const using = inUse(dataDir);
  if (!using.length) return;
  const all = releases(dataDir);
  const keep = keepFor(all, using);
  for (const version of all) if (!keep.has(version)) removeRelease(version);
  for (const os of ["win", "mac"] as const) {
    const builds = desktopBuilds(dataDir, os);
    const kept = keepFor(builds, using);
    for (const version of builds.filter((v) => !kept.has(v)))
      for (const file of list(desktopDir(dataDir, os)))
        if (new RegExp(`-${version.replaceAll(".", "\\.")}(-arm64)?\\.`).test(file))
          NodeFS.rmSync(NodePath.join(desktopDir(dataDir, os), file), { force: true });
  }
  prunePhone(dataDir);
};

/** Makes a nightly Stable: here, and on GitHub for everyone else (the `stable` branch). */
async function makeStable(asked: string | undefined) {
  const version = asked ?? versionAt(dataDir, "nightly");
  if (!version) throw new Error("There's no nightly yet.");
  if (!releases(dataDir).includes(version))
    throw new Error(`There's no ${version} here. See \`status\` for the ones kept.`);
  const commit = NodeFS.readFileSync(NodePath.join(releaseDir(dataDir, version), READY), "utf8");
  // `+`: going back to an earlier version is how to pull a bad one.
  capture("git", ["push", "-q", "origin", `+${commit.trim()}:refs/heads/stable`]);
  point(dataDir, "stable", version);
  console.log(`Stable is now ${version}.`);
  const mac = newestFor(macReleases(), version);
  if (mac) capture("gh", ["release", "edit", `desktop-v${mac}`, "--prerelease=false", "--latest"]);
  await sync();
}

function status() {
  const state = readState(dataDir);
  console.log(
    `gateway: ${versionAt(dataDir, "current") ?? "not run from here"}, on ${readTrack(dataDir)}`,
  );
  for (const track of ["stable", "nightly"] as const) {
    const version = versionAt(dataDir, track);
    const app = (os: "win" | "mac") =>
      (version && newestFor(desktopBuilds(dataDir, os), version)) ?? "none";
    console.log(
      version
        ? `${track}: ${version} (Windows ${app("win")}, Mac ${app("mac")})${canMoveTo(dataDir, version) ? "" : ", can't be switched to"}`
        : `${track}: none`,
    );
  }
  console.log(`kept: ${releases(dataDir).join(", ") || "none"}`);
  if (state.moving)
    console.log(
      `moving to ${state.moving.to}${state.moving.waitingFor.length ? `, waiting for ${state.moving.waitingFor.join(", ")}` : ""}`,
    );
  if (state.problem) console.log(`problem: ${state.problem}`);
}

/** One at a time; a lock left by a run that died is taken over. */
async function locked(work: () => Promise<void>) {
  NodeFS.mkdirSync(buildsDir, { recursive: true });
  const lock = NodePath.join(buildsDir, "lock");
  const holder = NodeFS.existsSync(lock) ? Number(NodeFS.readFileSync(lock, "utf8")) : 0;
  if (holder && NodeFS.existsSync(`/proc/${holder}`))
    throw new Error(`Already running (pid ${holder}).`);
  NodeFS.writeFileSync(lock, String(process.pid));
  try {
    await work();
  } finally {
    NodeFS.rmSync(lock, { force: true });
  }
}

// Last, once everything above is there.
const [command, wanted] = process.argv.slice(2);
try {
  if (command === "sync") await locked(sync);
  else if (command === "stable") await locked(() => makeStable(wanted));
  else if (command === "status") status();
  else {
    console.error("usage: cli.ts sync | stable [version] | status");
    process.exit(2);
  }
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
