import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";

/**
 * install.sh against a stand-in repository, with stand-ins for what would download or change this
 * machine. The Checks also run it for real, on a clean one.
 */
const script = fs.readFileSync(path.resolve(import.meta.dirname, "../install.sh"), "utf8");
let tmp, home, bin, origin, app;

const git = (...args) => execFileSync("git", args, { cwd: origin, stdio: "pipe" });
const commit = (files) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(origin, name)), { recursive: true });
    fs.writeFileSync(path.join(origin, name), text);
  }
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "change");
};
const pkg = (node) =>
  JSON.stringify({ engines: { node: `>=${node}` }, packageManager: "pnpm@1.2.3" });
const tool = (name, body) =>
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
const said = (name) => {
  const file = path.join(tmp, name);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n") : [];
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-install-"));
  [home, bin, origin] = ["home", "bin", "origin"].map((name) => path.join(tmp, name));
  for (const dir of [home, bin, origin]) fs.mkdirSync(dir);
  app = path.join(home, ".local/share/open-bot");
  git("init", "-q", "-b", "stable");
  commit({
    ".gitignore": "ran\n",
    "package.json": pkg("20.0.0"),
    "apps/gateway/dist/bin.mjs": `console.log("setup got", ...process.argv.slice(2));`,
  });
  for (const real of ["git", "node", "sh", "grep", "mktemp", "tail", "rm"])
    fs.symlinkSync(
      execFileSync("which", [real], { encoding: "utf8" }).trim(),
      path.join(bin, real),
    );
  tool("uname", "echo Linux");
  tool("id", "echo 1000");
  tool("npx", `echo "$@" >> "${tmp}/npx"`);
  tool("systemctl", `echo "$@" >> "${tmp}/systemctl"`);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** As `curl … | sh` runs it, without a terminal to ask questions on. */
const install = ({ text = script, args = [], env = {} } = {}) => {
  const command = path.join(bin, "sh");
  const { status, stdout, stderr, error } = spawnSync(command, ["-s", "--", ...args], {
    // A session of its own, so no terminal. (`setsid` does that too, but a Mac has none.)
    detached: true,
    input: text,
    encoding: "utf8",
    cwd: tmp,
    env: { HOME: home, PATH: bin, OPEN_BOT_REPO: origin, ...env },
  });
  if (error) throw error;
  return { status, out: stdout + stderr };
};

test("gets Stable, builds it with the project's own pnpm, and hands over to setup", () => {
  const { status, out } = install({ args: ["--no-tailscale"] });
  assert.equal(status, 0, out);
  assert.match(out, /setup got setup --no-tailscale/);
  assert.equal(said("npx").length, 2);
  for (const call of said("npx")) assert.match(call, /^--yes pnpm@1\.2\.3 /);
  assert.deepEqual(said("systemctl"), []);
});

test("run again, it updates, and doesn't restart a gateway nobody said to restart", () => {
  install();
  const unit = path.join(home, ".config/systemd/user/open-bot-gateway.service");
  fs.mkdirSync(path.dirname(unit), { recursive: true });
  fs.writeFileSync(unit, `ExecStart=node ${app}/apps/gateway/dist/bin.mjs serve`);
  commit({ news: "new" });
  const { status, out } = install();
  assert.equal(status, 0, out);
  assert.equal(fs.readFileSync(path.join(app, "news"), "utf8"), "new");
  assert.match(out, /When it suits you: systemctl --user restart open-bot-gateway/);
  assert.deepEqual(said("systemctl"), ["--user is-active --quiet open-bot-gateway"]);
});

test("says what's missing, in words, before it changes anything", () => {
  const without = (name) => fs.rmSync(path.join(bin, name));
  tool("uname", "echo Darwin");
  assert.match(install().out, /runs on Linux/);
  tool("uname", "echo Linux");
  tool("id", "echo 0");
  assert.match(install().out, /not as root/);
  tool("id", "echo 1000");
  without("npx");
  assert.match(install().out, /needs Node with npm/);
  without("git");
  const { status, out } = install();
  assert.equal(status, 1);
  assert.match(out, /needs git/);
  assert.equal(fs.existsSync(app), false);
});

test("a Node that's too old is named, with the one it needs", () => {
  commit({ "package.json": pkg("999.1.0") });
  const { status, out } = install();
  assert.equal(status, 1);
  assert.match(out, /needs Node >=999\.1\.0, and this is v\d+/);
  assert.deepEqual(said("npx"), []);
});

test("leaves alone what isn't its own", () => {
  const unit = path.join(home, ".config/systemd/user/open-bot-gateway.service");
  fs.mkdirSync(path.dirname(unit), { recursive: true });
  fs.writeFileSync(unit, "ExecStart=node /somewhere/else/bin.mjs serve");
  assert.match(install().out, /already runs here, from another folder/);
  fs.rmSync(unit);

  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, "mine"), "mine");
  assert.match(install().out, /something else in/);
  fs.rmSync(app, { recursive: true });

  install();
  fs.writeFileSync(path.join(app, "mine"), "mine");
  assert.match(install().out, /changes of yours/);
  assert.equal(fs.readFileSync(path.join(app, "mine"), "utf8"), "mine");
});

test("a step that fails shows why, and setup doesn't run", () => {
  tool("npx", "echo the disk is full; exit 1");
  const { status, out } = install();
  assert.equal(status, 1);
  assert.match(out, /the disk is full/);
  assert.doesNotMatch(out, /setup got/);
});

test("cut short on the way, it does nothing", () => {
  for (let i = 1; i < 12; i++) {
    install({ text: script.slice(0, Math.floor((script.length * i) / 12)) });
    assert.equal(fs.existsSync(app), false);
  }
  install({ text: script.slice(0, script.lastIndexOf("main")) });
  assert.equal(fs.existsSync(app), false);
  install(); // and it's the cut that made the difference
  assert.equal(fs.existsSync(app), true);
});
