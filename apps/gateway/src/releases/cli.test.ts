import * as NodeChild from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import { point, READY, versionAt } from "./layout.ts";

/** The command itself, start to end, with a tiny project instead of this one and no GitHub. */
let home: string;
let project: string;
let commit: string;
const git = (...args: ReadonlyArray<string>) =>
  NodeChild.execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
    { cwd: project, encoding: "utf8" },
  ).trim();

const cli = (...args: ReadonlyArray<string>) => {
  const run = NodeChild.spawnSync("node", [NodePath.join(import.meta.dirname, "cli.ts"), ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      OPEN_BOT_HOME: NodePath.join(home, "data"),
      PATH: `${NodePath.join(home, "bin")}${NodePath.delimiter}${process.env.PATH}`,
      EXPO_PUBLIC_GATEWAY_URL: "",
    },
  });
  return { code: run.status, said: run.stdout + run.stderr };
};
/** `gh` and `pnpm`, which say and do as little as they can. */
const standIn = (name: string, script: string) =>
  NodeFS.writeFileSync(NodePath.join(home, "bin", name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });

beforeAll(() => {
  home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-cli-"));
  project = NodePath.join(home, "project");
  for (const dir of ["bin", "data/builds", "data/downloads", "project"])
    NodeFS.mkdirSync(NodePath.join(home, dir), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(project, "package.json"), '{"version":"0.3.0"}');
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "One");
  commit = git("rev-parse", "HEAD");
  git("clone", "-q", project, NodePath.join(home, "data/builds/repo"));
  // Nothing the Windows app is made of has changed since its last build.
  NodeFS.writeFileSync(NodePath.join(home, "data/builds/windows.commit"), commit);
  standIn("pnpm", "exit 0");
});
afterAll(() => NodeFS.rmSync(home, { recursive: true, force: true }));

it("makes nothing while no commit has passed its checks", () => {
  standIn("gh", "echo '[]'");
  expect(cli("sync")).toEqual({ code: 0, said: "" });
  expect(cli("status").said).toContain("nightly: none");
  expect(cli("stable")).toMatchObject({ code: 1, said: "There's no nightly yet.\n" });
});

it("makes the commit that passed the nightly, once, and Stable only when told", () => {
  const data = NodePath.join(home, "data");
  standIn(
    "gh",
    `case "$1 $2" in "run list") echo '[{"headSha":"${commit}"}]';; *) echo '[]';; esac`,
  );
  const first = cli("sync");
  expect(first.said).toContain("Nightly is now 0.3.1.");
  expect(first.code).toBe(0);
  expect(NodeFS.readFileSync(NodePath.join(data, "releases/0.3.1", READY), "utf8").trim()).toBe(
    commit,
  );
  expect(cli("sync")).toEqual({ code: 0, said: "" });
  expect(versionAt(data, "stable")).toBeNull();

  const stable = cli("stable");
  expect(stable.said).toContain("Stable is now 0.3.1.");
  expect(stable.code).toBe(0);
  expect(git("rev-parse", "stable")).toBe(commit);
  expect(cli("stable", "0.3.99")).toMatchObject({ code: 1 });
});

it("says what broke, and does the rest", () => {
  standIn("gh", "echo 'GitHub is down' >&2; exit 1");
  point(NodePath.join(home, "data"), "nightly", "0.3.1");
  const { code, said } = cli("sync");
  expect(code).toBe(1);
  expect(said).toContain("The nightly:");
  expect(said).toContain("The Mac app:");
});
