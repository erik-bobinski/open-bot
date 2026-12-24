// Publishes the app's current JavaScript as an over-the-air update, served by the gateway on this
// machine (apps/gateway/src/appUpdates.ts). Installed release builds pick it up on their next
// launch or the next time they come back to the foreground.
//
// Run on the gateway's machine:  pnpm --filter @open-bot/mobile publish-update
// (every nightly does: apps/gateway/src/releases/cli.ts)
//   EXPO_PUBLIC_GATEWAY_URL  the gateway URL builds use (baked into the bundle as the default)
//   OPEN_BOT_HOME            the gateway's data dir (default ~/.open-bot)
//
// Only JavaScript and assets travel this way. A native change (new native module, permission or
// config plugin) needs a new build with a bumped `version` in app.json; until then the update goes
// only to installs that already have that native code (same runtime version).
//
// The first run creates the update-signing key in <data>/app-updates/keys. The private key stays
// there; the certificate is what builds embed (OPEN_BOT_UPDATES_CERT).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { prunePhone } from "../../gateway/src/releases/layout.ts";
import { BUILD } from "../../gateway/src/version.ts";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.OPEN_BOT_HOME ?? path.join(os.homedir(), ".open-bot");
const root = path.join(dataDir, "app-updates");
const keys = path.join(root, "keys");
/** What Settings → About says, and which gateways give it out: ones on this version or a later one. */
const version = process.argv[2] ?? BUILD.version;
const env = {
  ...process.env,
  OPEN_BOT_VERSION: version,
  EXPO_NO_TYPESCRIPT_SETUP: "1",
  CI: "1",
};

const run = (args, options = {}) =>
  execFileSync("npx", args, { cwd: app, env, encoding: "utf8", ...options });

if (!process.env.EXPO_PUBLIC_GATEWAY_URL)
  console.warn(
    "EXPO_PUBLIC_GATEWAY_URL isn't set: the update won't pre-fill the gateway URL on the Connect screen.",
  );

// 1. Signing key (once).
if (!fs.existsSync(path.join(keys, "private-key.pem"))) {
  fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
  run(
    [
      "expo-updates",
      "codesigning:generate",
      "--key-output-directory",
      keys,
      "--certificate-output-directory",
      keys,
      "--certificate-validity-duration-years",
      "10",
      "--certificate-common-name",
      "open-bot updates",
    ],
    { stdio: "inherit" },
  );
  fs.chmodSync(path.join(keys, "private-key.pem"), 0o600);
  console.log(`Created the update-signing key in ${keys}`);
}

// 2. Runtime version: only installs with the same native code get this update.
const config = JSON.parse(
  run(["expo", "config", "--json", "--type", "public"], { stdio: ["ignore", "pipe", "ignore"] }),
);
const runtimeVersion = config.runtimeVersion;
if (typeof runtimeVersion !== "string" || !/^[A-Za-z0-9._-]+$/.test(runtimeVersion))
  throw new Error(`Unexpected runtimeVersion in the app config: ${JSON.stringify(runtimeVersion)}`);

// 3. Export the bundles and assets, then move them into place in one step.
const publishedAt = String(Date.now());
const staging = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-update-"));
run(["expo", "export", "--platform", "ios", "--platform", "android", "--output-dir", staging], {
  stdio: "inherit",
});
fs.writeFileSync(path.join(staging, "expoConfig.json"), JSON.stringify(config));
fs.writeFileSync(path.join(staging, "version"), `${version}\n`);
const runtimeDir = path.join(root, runtimeVersion);
fs.mkdirSync(runtimeDir, { recursive: true });
const target = path.join(runtimeDir, publishedAt);
fs.cpSync(staging, target, { recursive: true });
fs.rmSync(staging, { recursive: true, force: true });

// 4. Keep the last few, and the ones Stable and Nightly give out.
prunePhone(dataDir);

console.log(
  `\nPublished update ${publishedAt} for runtime ${runtimeVersion} (${target}).\n` +
    "Installed apps on that version get it the next time they open or come back to the foreground.",
);
