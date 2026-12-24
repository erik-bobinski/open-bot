import * as NodeChild from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import { desktopBuilds, READY, versionAt, writeState } from "./layout.ts";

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
  // It looked before and there was nothing: that was today's. At the next 4 AM there is.
  expect(cli("sync").said).not.toContain("Making");
  writeState(data, { lookedAt: Date.now() - 25 * 60 * 60_000 });
  const first = cli("sync");
  expect(first.said).toContain("Nightly is now 0.3.1.");
  expect(first.code).toBe(0);
  expect(NodeFS.readFileSync(NodePath.join(data, "releases/0.3.1", READY), "utf8").trim()).toBe(
    commit,
  );
  const again = cli("sync");
  expect(again.said).not.toContain("Making");
  expect(again.code).toBe(0);
  expect(versionAt(data, "stable")).toBeNull();

  const stable = cli("stable");
  expect(stable.said).toContain("Stable is now 0.3.1.");
  expect(stable.code).toBe(0);
  expect(git("rev-parse", "stable")).toBe(commit);
  expect(cli("stable", "0.3.99")).toMatchObject({ code: 1 });
});

it("makes no version of a change that doesn't ship", () => {
  const data = NodePath.join(home, "data");
  const push = (file: string) => {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(project, file)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(project, file), "changed");
    git("add", "-A");
    git("commit", "-q", "-m", file);
    const head = git("rev-parse", "HEAD");
    standIn(
      "gh",
      `case "$1 $2" in "run list") echo '[{"headSha":"${head}"}]';; *) echo '[]';; esac`,
    );
  };
  for (const file of ["docs/a.md", "packages/client/src/a.test.ts", "apps/gateway/verify/a.mjs"]) {
    push(file);
    cli("sync", "--now");
    expect(versionAt(data, "nightly"), file).toBe("0.3.1");
  }
  push("packages/client/src/a.ts");
  // One a day, unless it's asked for.
  expect(cli("sync").code).toBe(0);
  expect(versionAt(data, "nightly")).toBe("0.3.1");
  expect(cli("sync", "--now").said).toContain("Nightly is now 0.3.5.");
  // The checks of an older commit, run again, don't take it back.
  standIn(
    "gh",
    `case "$1 $2" in "run list") echo '[{"headSha":"${commit}"}]';; *) echo '[]';; esac`,
  );
  cli("sync", "--now");
  expect(versionAt(data, "nightly")).toBe("0.3.5");
  // It starts some 25 programs, one after the other: on a busy machine that takes a while.
}, 60_000);

it("gets a Mac app of every version in use, however long GitHub takes", () => {
  const data = NodePath.join(home, "data");
  const asked = NodePath.join(home, "asked");
  /** GitHub, with these runs of the Mac build and these releases. */
  const github = (runs: ReadonlyArray<object>, releases: ReadonlyArray<object>) => {
    NodeFS.writeFileSync(asked, "");
    standIn(
      "gh",
      `case "$*" in
        *checks.yml*) echo '[]';;
        "run list"*) echo '${JSON.stringify(runs)}';;
        "release list"*) echo '${JSON.stringify(releases)}';;
        "release download"*) touch "$5/Open-Bot-$3.dmg" "$5/latest-mac.yml"; echo "$*" >> ${asked};;
        *) echo "$*" >> ${asked};;
      esac`,
    );
    expect(cli("sync").code).toBe(0);
    return NodeFS.readFileSync(asked, "utf8").trim().split("\n").filter(Boolean).sort();
  };
  const run = (version: string, status: string, conclusion = "", attempt = 1) => ({
    databaseId: Number(version.at(-1)),
    displayTitle: `Mac app ${version}`,
    status,
    conclusion,
    attempt,
  });
  const release = (version: string, isPrerelease = true) => ({
    tagName: `desktop-v${version}`,
    isDraft: false,
    isPrerelease,
  });
  // Stable is 0.3.1 and Nightly 0.3.5, from the tests before.
  expect(github([], [])).toEqual([
    expect.stringMatching(/^workflow run desktop\.yml .*version=0\.3\.1 -f commit=\w{40}$/),
    expect.stringMatching(/^workflow run desktop\.yml .*version=0\.3\.5 -f commit=\w{40}$/),
  ]);
  // Not asked twice; asked again when there was no Mac, but not for ever.
  expect(github([run("0.3.1", "queued"), run("0.3.5", "completed", "failure")], [])).toEqual([
    "run rerun 5 --failed",
  ]);
  expect(
    github([run("0.3.1", "in_progress"), run("0.3.5", "completed", "failure", 6)], []),
  ).toEqual([]);
  // One nobody here made (its checks failed) isn't taken, though it's older than Nightly.
  const got = github([], [release("0.3.1"), release("0.3.4"), release("0.3.5")]);
  expect(got.filter((line) => line.startsWith("release download"))).toHaveLength(2);
  expect(got).toContain("release edit desktop-v0.3.1 --prerelease=false --latest");
  expect([...desktopBuilds(data, "mac")].sort()).toEqual(["0.3.1", "0.3.5"]);
  expect(github([], [release("0.3.1", false), release("0.3.5")])).toEqual([]);
});

it("says what broke, and does the rest", () => {
  standIn("gh", "echo 'GitHub is down' >&2; exit 1");
  const { code, said } = cli("sync", "--now");
  expect(code).toBe(1);
  expect(said).toContain("The nightly:");
  expect(said).toContain("The Mac app:");
});
