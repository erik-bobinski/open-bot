// Mirrors the newest macOS build (a `desktop-v*` GitHub release made by
// .github/workflows/desktop.yml, which needs a Mac to run on) into
// <dataDir>/downloads/desktop/mac, where the gateway serves it (/downloads) and installed apps look
// for updates. Uses this machine's `gh` login, so the apps never need a GitHub token. Run by the
// open-bot-desktop-sync timer; safe to run any time. Windows builds: desktop-builds.mjs.
//
//   node apps/gateway/scripts/sync-desktop.mjs        OPEN_BOT_HOME = data dir (~/.open-bot)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KEEP = 3; // builds kept
const FEED = "latest-mac.yml";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const dataDir = process.env.OPEN_BOT_HOME ?? path.join(os.homedir(), ".open-bot");
const desktopDir = path.join(dataDir, "downloads", "desktop");
const dest = path.join(desktopDir, "mac");
const marker = path.join(desktopDir, ".release");

const gh = (...args) => execFileSync("gh", args, { cwd: repo, encoding: "utf8" });

const releases = JSON.parse(gh("release", "list", "--limit", "30", "--json", "tagName,createdAt"));
const newest = releases
  .filter((r) => r.tagName.startsWith("desktop-v"))
  .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
if (!newest) {
  console.log("No desktop release yet.");
  process.exit(0);
}
fs.mkdirSync(dest, { recursive: true });
const current = fs.existsSync(marker) ? fs.readFileSync(marker, "utf8").trim() : "";
if (current === newest.tagName) process.exit(0);

const tmp = fs.mkdtempSync(path.join(dataDir, "downloads", ".desktop-"));
try {
  const patterns = ["*.dmg", "*.zip", FEED].flatMap((p) => ["--pattern", p]);
  gh("release", "download", newest.tagName, "--dir", tmp, ...patterns);
  // Builds first, the feed file last: an app never sees a version it can't fetch.
  for (const file of fs.readdirSync(tmp).filter((f) => f !== FEED))
    fs.renameSync(path.join(tmp, file), path.join(dest, file));
  fs.renameSync(path.join(tmp, FEED), path.join(dest, FEED));
  for (const kind of [/^Open-Bot-.*\.dmg$/, /^Open-Bot-.*\.zip$/]) {
    const age = (f) => fs.statSync(path.join(dest, f)).mtimeMs;
    const builds = fs.readdirSync(dest).filter((f) => kind.test(f));
    for (const old of builds.sort((a, b) => age(b) - age(a)).slice(KEEP))
      fs.rmSync(path.join(dest, old), { force: true });
  }
  fs.writeFileSync(marker, `${newest.tagName}\n`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`Published ${newest.tagName} to ${dest}.`);
