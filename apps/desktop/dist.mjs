// Packages the app for this computer's own system into release/, with Open Bot's version in it: left at
// package.json's, it would offer an update for good. Extra arguments go to electron-builder.
//
//   pnpm --filter @open-bot/desktop dist        build the web app first: pnpm --filter @open-bot/web build
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

import { BUILD } from "../gateway/src/version.ts";

const builder = createRequire(import.meta.url).resolve("electron-builder/cli.js");
const args = [`-c.extraMetadata.version=${BUILD.version}`, ...process.argv.slice(2)];
execFileSync(process.execPath, [builder, ...args], { cwd: import.meta.dirname, stdio: "inherit" });
