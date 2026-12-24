import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { needed } from "./ready.mjs";

const dirs = [];
after(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

test("a change gets the checks it needs", () => {
  const of = (...files) =>
    Object.entries(needed(files))
      .filter(([, on]) => on)
      .map(([name]) => name)
      .join(" ");
  assert.equal(of("docs/architecture.md", "README.md"), "");
  assert.equal(of("apps/gateway/src/store.ts"), "code app older");
  assert.equal(of("packages/contracts/src/rpc.ts"), "code app older");
  assert.equal(of("apps/web/src/App.tsx"), "code app desktop");
  assert.equal(of("apps/desktop/src/main.ts"), "code desktop");
  assert.equal(of("apps/mobile/src/App.tsx"), "code");
  assert.equal(of("install.sh"), "code");
  assert.equal(of("pnpm-lock.yaml"), "code app older desktop");
});

test("only what was checked can be pushed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-ready-"));
  dirs.push(dir);
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], {
      cwd: dir,
      encoding: "utf8",
    }).trim();
  fs.cpSync(import.meta.dirname, path.join(dir, "scripts"), { recursive: true });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "One");
  const push = (commit) =>
    spawnSync("node", ["scripts/pre-push.mjs"], {
      cwd: dir,
      encoding: "utf8",
      input: `refs/heads/x ${commit} refs/heads/x ${"0".repeat(40)}\n`,
    });
  const no = push(git("rev-parse", "HEAD"));
  assert.equal(no.status, 1);
  assert.match(no.stderr, /pnpm run ready/);

  // What `ready` writes down when everything passed.
  const file = path.resolve(dir, git("rev-parse", "--git-path", "open-bot-ready"));
  fs.appendFileSync(file, `${git("rev-parse", "HEAD^{tree}")}\n`);
  assert.equal(push(git("rev-parse", "HEAD")).status, 0);
  // Another message, the same files: still checked. Other files: not.
  git("commit", "-q", "--amend", "-m", "One, said better");
  assert.equal(push(git("rev-parse", "HEAD")).status, 0);
  fs.writeFileSync(path.join(dir, "new.txt"), "new");
  git("add", "-A");
  git("commit", "-q", "-m", "Two");
  assert.equal(push(git("rev-parse", "HEAD")).status, 1);
  assert.equal(push("0".repeat(40)).status, 0); // deleting a branch
});
