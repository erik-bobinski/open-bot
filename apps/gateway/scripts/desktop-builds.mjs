// Builds the Windows app on the gateway host and keeps its two update tracks, which installed apps
// choose between in Settings → About:
//
//   node apps/gateway/scripts/desktop-builds.mjs nightly [--force]   build main, if the app changed
//   node apps/gateway/scripts/desktop-builds.mjs stable [version]    make a nightly the stable build
//   node apps/gateway/scripts/desktop-builds.mjs status
//
// Nightly lives in <dataDir>/downloads/desktop/nightly/win, stable in …/desktop/win; the gateway
// serves both (/downloads). A stable build is a nightly that has been tried: the same file, copied.
// Builds happen in a clone of their own (<dataDir>/builds/repo), so the checkout the gateway runs
// from isn't touched. Run by the open-bot-desktop-nightly timer. OPEN_BOT_HOME = data dir.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KEEP = 3; // builds kept per track, to go back to
/** What the desktop app is made of: a change anywhere else doesn't need a build. */
const APP_PATHS = ["apps/desktop", "apps/web", "packages", "pnpm-lock.yaml", "package.json"];

const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const dataDir = process.env.OPEN_BOT_HOME ?? path.join(os.homedir(), ".open-bot");
const buildsDir = path.join(dataDir, "builds");
const repo = path.join(buildsDir, "repo");
const TRACKS = {
  nightly: path.join(dataDir, "downloads/desktop/nightly/win"),
  stable: path.join(dataDir, "downloads/desktop/win"),
};
const installer = (version) => `Open-Bot-Setup-${version}.exe`;
/** Each build's own update feed, kept beside it so any of them can become `latest.yml`. */
const feedOf = (version) => `Open-Bot-Setup-${version}.yml`;

const capture = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8" }).trim();
const run = (cmd, args, cwd, env = process.env) =>
  execFileSync(cmd, args, { cwd, env, stdio: "inherit" });
const versionIn = (feed) => /^version:\s*(\S+)/m.exec(fs.readFileSync(feed, "utf8"))?.[1];
const current = (track) => {
  const feed = path.join(TRACKS[track], "latest.yml");
  return fs.existsSync(feed) ? versionIn(feed) : undefined;
};

const [command, ...rest] = process.argv.slice(2);
if (command === "nightly") nightly(rest.includes("--force"));
else if (command === "stable") stable(rest[0]);
else if (command === "status") status();
else {
  console.error("usage: desktop-builds.mjs nightly [--force] | stable [version] | status");
  process.exit(2);
}

function nightly(force) {
  fs.mkdirSync(buildsDir, { recursive: true });
  withLock(() => {
    if (!fs.existsSync(path.join(repo, ".git")))
      run("git", ["clone", "-q", capture("git", ["remote", "get-url", "origin"], checkout), repo]);
    run("git", ["fetch", "-q", "origin", "main"], repo);
    const commit = capture("git", ["rev-parse", "origin/main"], repo);
    const marker = path.join(buildsDir, "nightly.json");
    const last = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, "utf8")).commit : null;
    if (!force && last && !appChanged(last, commit)) return;

    run("git", ["checkout", "-q", "--force", "--detach", commit], repo);
    const base = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8")).version;
    // The same version as apps/gateway/src/version.ts.
    const count = capture("git", ["rev-list", "--count", "HEAD"], repo);
    const version = `${base.split(".").slice(0, 2).join(".")}.${count}`;
    console.log(`Building ${version} (${commit.slice(0, 7)})`);
    run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], repo);
    run("pnpm", ["--filter", "@open-bot/web", "build"], repo);
    const app = path.join(repo, "apps/desktop");
    run("pnpm", ["exec", "vp", "pack"], app);
    const out = path.join(app, "release");
    fs.rmSync(out, { recursive: true, force: true });
    const args = ["--win", "nsis", "--x64", "--publish", "never"];
    withWineStandIn(app, (env) =>
      run(
        "pnpm",
        ["exec", "electron-builder", ...args, `-c.extraMetadata.version=${version}`],
        app,
        env,
      ),
    );
    const built = path.join(out, "latest.yml");
    if (versionIn(built) !== version) throw new Error(`The build isn't ${version}.`);
    fs.renameSync(built, path.join(out, feedOf(version)));
    publish(out, version, "nightly");
    fs.rmSync(out, { recursive: true, force: true });
    fs.writeFileSync(marker, `${JSON.stringify({ commit, version, builtAt: Date.now() })}\n`);
    console.log(`Nightly is now ${version}.`);
  });
}

function stable(wanted) {
  const version = wanted ?? current("nightly");
  if (!version) throw new Error("There's no nightly build yet.");
  if (!/^[\d.]+$/.test(version) || !fs.existsSync(path.join(TRACKS.nightly, feedOf(version))))
    throw new Error(`There's no nightly ${version}. See \`status\` for the ones kept.`);
  publish(TRACKS.nightly, version, "stable");
  console.log(`Stable is now ${version}.`);
}

function status() {
  for (const track of Object.keys(TRACKS)) {
    const kept = fs.existsSync(TRACKS[track])
      ? fs
          .readdirSync(TRACKS[track])
          .flatMap((f) => /^Open-Bot-Setup-(.+)\.exe$/.exec(f)?.[1] ?? [])
      : [];
    console.log(
      `${track}: ${current(track) ?? "none"}${kept.length ? ` (kept: ${kept.join(", ")})` : ""}`,
    );
  }
}

/** Copies a build into a track. The feed goes last: an app never sees a version it can't fetch. */
function publish(from, version, track) {
  const dest = TRACKS[track];
  fs.mkdirSync(dest, { recursive: true });
  for (const file of [installer(version), `${installer(version)}.blockmap`, feedOf(version)])
    fs.copyFileSync(path.join(from, file), path.join(dest, file));
  const next = path.join(dest, ".latest.yml");
  fs.copyFileSync(path.join(from, feedOf(version)), next);
  fs.renameSync(next, path.join(dest, "latest.yml"));
  const age = (f) => fs.statSync(path.join(dest, f)).mtimeMs;
  const old = fs
    .readdirSync(dest)
    .filter((f) => /^Open-Bot-Setup-.*\.exe$/.test(f) && f !== installer(version))
    .sort((a, b) => age(b) - age(a))
    .slice(KEEP - 1);
  for (const exe of old)
    for (const file of [exe, `${exe}.blockmap`, exe.replace(/\.exe$/, ".yml")])
      fs.rmSync(path.join(dest, file), { force: true });
}

function appChanged(from, to) {
  if (from === to) return false;
  try {
    return capture("git", ["diff", "--name-only", from, to, "--", ...APP_PATHS], repo) !== "";
  } catch {
    return true; // a commit that's gone (history was rewritten)
  }
}

/**
 * electron-builder runs `wine <stub installer>` on Linux for one thing: the stub writes out the
 * uninstaller it carries. On macOS it reads that out of the file itself instead, so this puts a
 * `wine` on PATH that does the same (the result is byte for byte what Wine's is).
 */
function withWineStandIn(app, use) {
  const builder = fs.realpathSync(path.join(app, "node_modules/electron-builder/package.json"));
  const nsis = createRequire(builder).resolve("app-builder-lib/out/targets/nsis/nsisUtil.js");
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-wine-"));
  fs.writeFileSync(
    path.join(bin, "wine"),
    `#!/usr/bin/env node
const path = require("node:path");
const stub = process.argv[2];
const uninstaller = path.join(path.dirname(stub), path.basename(stub, "exe") + "__uninstaller.exe");
require(${JSON.stringify(nsis)})
  .UninstallerReader.exec(stub, uninstaller)
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
`,
    { mode: 0o755 },
  );
  try {
    return use({ ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
}

/** One build at a time; a lock left by a build that died is taken over. */
function withLock(work) {
  const lock = path.join(buildsDir, "lock");
  const holder = fs.existsSync(lock) ? Number(fs.readFileSync(lock, "utf8")) : 0;
  if (holder && fs.existsSync(`/proc/${holder}`)) {
    console.log(`A build is already running (pid ${holder}).`);
    return;
  }
  fs.writeFileSync(lock, String(process.pid));
  try {
    work();
  } finally {
    fs.rmSync(lock, { force: true });
  }
}
