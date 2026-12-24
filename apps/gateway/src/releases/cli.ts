/**
 * Releases on the gateway's machine (docs/development.md, "Stable and Nightly"):
 *
 *   node apps/gateway/src/releases/cli.ts sync [--now]       make the day's nightly if it's due (or a
 *                                                            new one now), then move the gateway to
 *                                                            the version its track is on
 *   node apps/gateway/src/releases/cli.ts stable [version]   make a nightly the Stable release
 *   node apps/gateway/src/releases/cli.ts status
 *
 * `sync` is safe to run any time and does nothing when there's nothing to do; the open-bot-releases
 * timer runs it, and so does picking another track. A nightly is the newest commit on main whose
 * Checks passed on GitHub, once a day, if it changed anything that ships. The gateway and every app are made from
 * it, so they all have the same version. Uses this machine's `gh` login; the apps never need one.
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
  compareVersions,
  desktopBuilds,
  desktopDir,
  inUse,
  keepFor,
  list,
  newestFor,
  nightlyDue,
  point,
  prunePhone,
  READY,
  readState,
  readTrack,
  releaseDir,
  releases,
  releasesDir,
  versionAt,
  writeState,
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

/** What the gateway and the apps are made of: a change anywhere else isn't a new version of them. */
const SHIPS = [
  "apps/gateway/src",
  "apps/gateway/package.json",
  "apps/web",
  "apps/desktop",
  "apps/mobile",
  "packages",
  "package.json",
  "pnpm-lock.yaml",
  ":(exclude)*.test.ts",
  ":(exclude)*.test.tsx",
  ":(exclude)apps/desktop/verify.mjs",
];

/** `sync --now`: a nightly now, whenever the last one was. */
const now = process.argv.includes("--now");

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
  await part("The Mac app", macApps);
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
  const last = versionAt(dataDir, "nightly");
  const looked = Math.max(readState(dataDir).lookedAt, last ? madeAt(last) : 0);
  if (!now && !nightlyDue(looked, Date.now())) return;
  await newestNightly(last);
  // Not when that failed: then it's tried again in a while.
  writeState(dataDir, { lookedAt: Date.now() });
};

const newestNightly = async (last: string | null) => {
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
  if (last && compareVersions(version, last) <= 0) return;
  if (last && !shipsSince(commitOf(last), commit)) return;
  await build(version, commit);
  point(dataDir, "nightly", version);
  console.log(`Nightly is now ${version}.`);
};

const madeAt = (version: string) =>
  NodeFS.statSync(NodePath.join(releaseDir(dataDir, version), READY)).mtimeMs;
const commitOf = (version: string) =>
  NodeFS.readFileSync(NodePath.join(releaseDir(dataDir, version), READY), "utf8").trim();
const shipsSince = (from: string, to: string) => {
  try {
    return capture("git", ["diff", "--name-only", from, to, "--", ...SHIPS]) !== "";
  } catch {
    return true; // that commit is gone (history was rewritten)
  }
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
  const has = (app: string) => NodeFS.existsSync(NodePath.join(dir, "apps", app));
  await Promise.all([
    has("desktop") && buildWindows(dir, version, desktopDir(dataDir, "win"), run),
    has("mobile") &&
      process.env.EXPO_PUBLIC_GATEWAY_URL &&
      run("node", ["scripts/publish-update.mjs", version], NodePath.join(dir, "apps/mobile"), {
        ...process.env,
        OPEN_BOT_HOME: dataDir,
      }),
  ]);
  NodeFS.writeFileSync(NodePath.join(dir, READY), `${commit}\n`);
}

const removeRelease = (version: string) => {
  const dir = releaseDir(dataDir, version);
  if (NodeFS.existsSync(dir)) NodeFS.rmSync(dir, { recursive: true, force: true });
  capture("git", ["worktree", "prune"]);
};

/**
 * Mac apps are built on GitHub, which has Macs (.github/workflows/desktop.yml): one for every version
 * in use here, asked for once it's made, and again when GitHub had no Mac to spare. It takes a while;
 * until it's there, Macs are offered the one before.
 */
const macApps = () => {
  const published = macReleases();
  const have = new Set(desktopBuilds(dataDir, "mac"));
  const stable = versionAt(dataDir, "stable");
  for (const version of new Set(inUse(dataDir))) {
    const release = published.find((r) => r.version === version);
    if (!release) askForMac(version);
    else if (!have.has(version)) fetchMac(version);
    // What people find on GitHub.
    if (release?.isPrerelease && version === stable)
      capture("gh", ["release", "edit", `desktop-v${version}`, "--prerelease=false", "--latest"]);
  }
};

const MAC_TRIES = 6;
const askForMac = (version: string) => {
  const runs = JSON.parse(
    capture(
      "gh",
      "run list --workflow desktop.yml --limit 40 --json databaseId,displayTitle,status,conclusion,attempt".split(
        " ",
      ),
    ),
  ) as ReadonlyArray<{
    databaseId: number;
    displayTitle: string;
    status: string;
    conclusion: string;
    attempt: number;
  }>;
  // The name the workflow gives its run.
  const last = runs.find((r) => r.displayTitle === `Mac app ${version}`);
  if (!last) {
    const inputs = ["-f", `version=${version}`, "-f", `commit=${commitOf(version)}`];
    capture("gh", ["workflow", "run", "desktop.yml", "--ref", "main", ...inputs]);
    console.log(`Asked GitHub for the Mac app ${version}.`);
  } else if (last.status === "completed" && last.conclusion !== "success") {
    if (last.attempt >= MAC_TRIES) return;
    capture("gh", ["run", "rerun", String(last.databaseId), "--failed"]);
    console.log(`Asked GitHub for the Mac app ${version} again (it was ${last.conclusion}).`);
  }
};

const fetchMac = (version: string) => {
  const dir = desktopDir(dataDir, "mac");
  NodeFS.mkdirSync(dir, { recursive: true });
  const tmp = NodeFS.mkdtempSync(NodePath.join(dataDir, "downloads", ".mac-"));
  try {
    const patterns = ["*.dmg", "*.zip", APPS.mac.feed].flatMap((p) => ["--pattern", p]);
    capture("gh", ["release", "download", `desktop-v${version}`, "--dir", tmp, ...patterns]);
    // The feed goes last: an app never sees a version it can't fetch.
    for (const file of list(tmp).filter((f) => f !== APPS.mac.feed))
      NodeFS.renameSync(NodePath.join(tmp, file), NodePath.join(dir, file));
    NodeFS.renameSync(NodePath.join(tmp, APPS.mac.feed), NodePath.join(dir, APPS.mac.own(version)));
  } finally {
    NodeFS.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`Fetched the Mac app ${version}.`);
};

const macReleases = () =>
  (
    JSON.parse(
      capture("gh", [
        "release",
        "list",
        "--limit",
        "100",
        "--json",
        "tagName,isDraft,isPrerelease",
      ]),
    ) as ReadonlyArray<{ tagName: string; isDraft: boolean; isPrerelease: boolean }>
  ).flatMap(({ tagName, isDraft, isPrerelease }) => {
    const version = /^desktop-v([\d.]+)$/.exec(tagName)?.[1];
    return version && !isDraft ? [{ version, isPrerelease }] : [];
  });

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
  // `+`: going back to an earlier version is how to pull a bad one.
  // It passed on GitHub; the pre-push hook is for what hasn't been anywhere yet.
  capture("git", [
    "push",
    "-q",
    "--no-verify",
    "origin",
    `+${commitOf(version)}:refs/heads/stable`,
  ]);
  point(dataDir, "stable", version);
  console.log(`Stable is now ${version}.`);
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
    console.error("usage: cli.ts sync [--now] | stable [version] | status");
    process.exit(2);
  }
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
