import * as NodeFS from "node:fs";
import { createRequire } from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { APPS } from "./layout.ts";

type Run = (
  cmd: string,
  args: ReadonlyArray<string>,
  cwd: string,
  env?: NodeJS.ProcessEnv,
) => Promise<void>;

/** Builds the Windows installer on Linux from a release (its web app is built) into `dest`. */
export async function buildWindows(release: string, version: string, dest: string, run: Run) {
  const app = NodePath.join(release, "apps/desktop");
  await run("pnpm", ["exec", "vp", "pack"], app);
  const out = NodePath.join(app, "release");
  NodeFS.rmSync(out, { recursive: true, force: true });
  const bin = wineStandIn(app);
  try {
    await run(
      "pnpm",
      [
        "exec",
        "electron-builder",
        "--win",
        "nsis",
        "--x64",
        "--publish",
        "never",
        `-c.extraMetadata.version=${version}`,
      ],
      app,
      { ...process.env, PATH: `${bin}${NodePath.delimiter}${process.env.PATH}` },
    );
  } finally {
    NodeFS.rmSync(bin, { recursive: true, force: true });
  }
  const feed = NodePath.join(out, APPS.win.feed);
  if (/^version:\s*(\S+)/m.exec(NodeFS.readFileSync(feed, "utf8"))?.[1] !== version)
    throw new Error(`The Windows build isn't ${version}.`);
  NodeFS.mkdirSync(dest, { recursive: true });
  const installer = `Open-Bot-Setup-${version}.exe`;
  for (const file of [installer, `${installer}.blockmap`])
    NodeFS.copyFileSync(NodePath.join(out, file), NodePath.join(dest, file));
  // The feed goes last: an app never sees a version it can't fetch.
  NodeFS.copyFileSync(feed, NodePath.join(dest, APPS.win.own(version)));
  NodeFS.rmSync(out, { recursive: true, force: true });
}

/**
 * electron-builder runs `wine <stub installer>` on Linux for one thing: the stub writes out the
 * uninstaller it carries. On macOS it reads that out of the file itself instead, so this puts a
 * `wine` on PATH that does the same (the result is byte for byte what Wine's is).
 */
const wineStandIn = (app: string): string => {
  const builder = NodeFS.realpathSync(
    NodePath.join(app, "node_modules/electron-builder/package.json"),
  );
  const nsis = createRequire(builder).resolve("app-builder-lib/out/targets/nsis/nsisUtil.js");
  const bin = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-wine-"));
  NodeFS.writeFileSync(
    NodePath.join(bin, "wine"),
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
  return bin;
};
