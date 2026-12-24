// Whether the Stable apps still work with this checkout's gateway. Gateway and apps don't update at
// the same moment (a phone in a drawer, a Mac app that's installed by hand), so nothing ships that
// breaks the ones people have:
//
//   pnpm run verify:older            against the `stable` branch
//   pnpm run verify:older <commit>   against another version
//
// 1. Every message, read with the other version's definitions (wire.ts).
// 2. Stable's own `verify`: its app and its sample data, on this gateway.
// 3. Going back: Stable's gateway, on data this gateway has written (releases/trial.ts).
//
// A change that can't work with them raises OLDEST_PROTOCOL (packages/contracts/src/rpc.ts). Then it's
// checked that they're told to update instead.
//
// The first run for a version installs and builds it in ~/.cache/open-bot; later ones reuse that.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

/**
 * Checks of that version's that this gateway fails on purpose, by commit, with the reason. Only for
 * a check that looks at something meant to change; never for an app that stops working.
 */
const CHANGED = {};

/**
 * Mistakes in that version's checks, by commit: they can't be mended there any more. Each has to look
 * for the same thing as before.
 */
const MENDED = {
  e2c5f1c08b1677cc12e99c63bb192310b7d18cdc: [
    {
      // It compared the sidebar's line and the chat's at one moment, and on a slow machine that can be
      // between the one changing and the other.
      from: "    await sleep(1500); // it waits a second before it shows\n",
      to: `    await sleep(1500); // it waits a second before it shows
    await page.until("the sidebar says the same", () => {
      const says = document.querySelector(".shimmer")?.textContent;
      return says && document.querySelector("nav").innerText.includes(says);
    });
`,
    },
  ],
  "16293624d2209b1b9eb4ac8131e1c1911342375c": [
    {
      // It typed into a page as soon as that had loaded, and on a slow machine its window doesn't have
      // the keyboard yet.
      from: "    const text = `user.name+tag@example.com ",
      to: "    await sleep(3000);\n    const text = `user.name+tag@example.com ",
    },
  ],
};

const wanted = process.argv.slice(2).find((arg) => arg !== "--") ?? "stable";
let commit;
for (const name of [`origin/${wanted}`, wanted])
  try {
    commit ??= git("rev-parse", "--verify", "--quiet", `${name}^{commit}`);
  } catch {
    // not that one
  }
if (!commit) {
  console.log(`No "${wanted}" here. Fetch it first: git fetch origin ${wanted}`);
  process.exit(1);
}
if (commit === git("rev-parse", "HEAD") && !git("status", "--porcelain")) {
  console.log("This is that version.");
  process.exit(0);
}

console.log(`Against ${wanted}: ${git("log", "-1", "--format=%h %s", commit)}`);

/** Runs a step to its end and gives what it said. */
const run = (cmd, args, options = {}) =>
  new Promise((done) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
    let said = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (part) => (said += part));
    child.once("error", (error) => done({ ok: false, said: error.message }));
    child.once("exit", (code) => done({ ok: code === 0, said: said.trim() }));
  });
const must = async (...args) => {
  const { ok, said } = await run(...args);
  if (!ok) throw new Error(`${args[0]} ${args[1].join(" ")} failed:\n${said.slice(-3000)}`);
};

const cache = path.join(
  process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache"),
  "open-bot",
);
const older = path.join(cache, commit.slice(0, 12));
const ready = path.join(older, ".ready");
if (!fs.existsSync(ready)) {
  console.log(`Building ${wanted} (${commit.slice(0, 7)}) once…`);
  fs.rmSync(older, { recursive: true, force: true });
  fs.mkdirSync(cache, { recursive: true });
  // A clone of its own rather than a worktree: this checkout's list of worktrees stays as it is.
  await must("git", ["clone", "-q", "--no-checkout", root, older]);
  await must("git", ["checkout", "-q", "--detach", commit], { cwd: older });
  const env = { ...process.env, ELECTRON_SKIP_BINARY_DOWNLOAD: "1", CI: "1" };
  await must("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: older, env });
  await must("pnpm", ["--filter", "@open-bot/web", "build"], { cwd: older });
  // Its own gateway stays as bin.ts for going back; its checks start whatever OPEN_BOT_TRY_GATEWAY is.
  const bin = path.join(older, "apps/gateway/src/bin.ts");
  const own = path.join(older, "apps/gateway/src/ownBin.ts");
  fs.renameSync(bin, own);
  fs.writeFileSync(bin, 'await import(process.env.OPEN_BOT_TRY_GATEWAY || "./ownBin.ts");\n');
  fs.writeFileSync(ready, "");
}

// This one starts desktops with that version's own code, not with this gateway: nothing to learn here.
fs.writeFileSync(
  path.join(older, "apps/gateway/verify/keyboard.ts"),
  'console.log("not tried: it only runs that version\'s own code");\n',
);
const checks = path.join(older, "apps/gateway/verify/verify.mjs");
for (const { from, to } of MENDED[commit] ?? []) {
  const before = fs.readFileSync(checks, "utf8");
  if (before.includes(to)) continue; // from an earlier run
  if (!before.includes(from)) throw new Error(`Nothing to mend in ${commit.slice(0, 7)}: ${from}`);
  fs.writeFileSync(
    checks,
    before.replace(from, () => to),
  );
}

const protocol = (checkout, name) => {
  const code = fs.readFileSync(path.join(checkout, "packages/contracts/src/rpc.ts"), "utf8");
  return Number(new RegExp(`export const ${name} = (\\d+);`).exec(code)[1]);
};
const theirs = protocol(older, "PROTOCOL_VERSION");
/** This gateway doesn't take that version's apps any more, on purpose. */
const leftBehind = theirs < protocol(root, "OLDEST_PROTOCOL");

/** What the gateway answers an app that's left behind (what it does then: `verify`, "too old"). */
const turnedAway = async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-older-"));
  const port = 20_000 + (process.pid % 20_000);
  const args = ["apps/gateway/src/bin.ts", "serve", "--port", String(port), "--data-dir", dataDir];
  const gateway = spawn("node", args, { cwd: root, stdio: "ignore" });
  const gone = new Promise((done) => gateway.once("exit", done));
  try {
    for (let i = 0; i < 100; i++) {
      await new Promise((done) => setTimeout(done, 100));
      const token = path.join(dataDir, "token");
      if (!fs.existsSync(token)) continue;
      const address = `http://127.0.0.1:${port}/api/auth?v=${theirs}&token=${fs.readFileSync(token, "utf8").trim()}`;
      const answer = await fetch(address).catch(() => null);
      if (answer) return answer.status === 426 ? null : `it answers ${answer.status}, not 426`;
    }
    return "the gateway didn't start";
  } finally {
    gateway.kill();
    await gone;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
};

let failed = false;
/** `work` gives what's wrong, or null; `false` when there was nothing to check. */
const step = async (name, work) => {
  const started = Date.now();
  const problem = await work();
  if (problem === false) return console.log(`  skip  ${name}: it's from before it could`);
  failed ||= Boolean(problem);
  const took = `${((Date.now() - started) / 1000).toFixed(0)} s`;
  console.log(
    problem
      ? `  FAIL  ${name}\n${problem.replace(/^/gm, "        ")}`
      : `  ok    ${name} (${took})`,
  );
};

/** Stable's `verify` on this checkout's gateway: what failed, or null. */
const olderApp = async () => {
  const { ok, said } = await run("node", ["apps/gateway/verify/verify.mjs"], {
    cwd: older,
    env: {
      ...process.env,
      OPEN_BOT_TRY_GATEWAY: path.join(root, "apps/gateway/src/bin.ts"),
      OPEN_BOT_WEB_DIST: path.join(older, "apps/web/dist"),
    },
  });
  const out = path.join(root, "verify-output", "older-app");
  fs.rmSync(out, { recursive: true, force: true });
  if (fs.existsSync(path.join(older, "verify-output")))
    fs.cpSync(path.join(older, "verify-output"), out, { recursive: true });
  if (ok) return null;
  const meant = Object.keys(CHANGED[commit] ?? {});
  const bad = said
    .split(/\n(?= {2}(?:ok|FAIL|skip) )/)
    .filter((line) => /^\s*FAIL/.test(line) && !meant.some((name) => line.includes(name)));
  // Failing without saying what: the run itself broke.
  return bad.length || !said.includes("FAIL") ? bad.join("\n") || said.slice(-3000) : null;
};

/** What to check, each to be started when it's its turn. */
const steps = [
  () =>
    step("every message is understood both ways", async () => {
      const { ok, said } = await run("node", ["apps/gateway/verify/wire.ts", older], { cwd: root });
      return ok ? null : said;
    }),
  () => leftBehind && step("the older app is told to update", turnedAway),
  () =>
    leftBehind ||
    step("the older app works on this gateway", async () => {
      // Its checks can't be mended any more, and one or two depend on how fast the machine is: what's
      // really broken is broken the second time too.
      const problem = await olderApp();
      return (
        problem && (console.log(`        (once more, because of: ${problem.trim()})`), olderApp())
      );
    }),
  () =>
    step("the older gateway can take over the data again", async () => {
      const trial = path.join(older, "apps/gateway/src/releases/trial.ts");
      if (!fs.existsSync(trial)) return false; // cli.ts won't go back to it either
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-older-"));
      try {
        await must("node", ["apps/gateway/verify/seed.ts", dataDir], { cwd: root });
        const { ok, said } = await run("node", [trial, dataDir]);
        return ok ? null : said;
      } finally {
        fs.rmSync(dataDir, { recursive: true, force: true });
      }
    }),
];
// A small machine (GitHub's has 4 cores) does them one by one: the older app opens a dozen browsers.
if (os.availableParallelism() >= 8) await Promise.all(steps.map((start) => start()));
else for (const start of steps) await start();

console.log(
  failed
    ? "Stable's apps wouldn't work with this gateway"
    : leftBehind
      ? "Stable's apps don't work with this gateway, and say so: they have to update"
      : "Stable's apps work with this gateway",
);
process.exit(failed ? 1 : 0);
