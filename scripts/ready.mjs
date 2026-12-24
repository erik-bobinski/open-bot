// Everything a change has to pass on your own machine before it's pushed:
//
//   pnpm run ready
//
// Commit first: what's checked has to be exactly what's pushed. It remembers what passed, and the
// pre-push hook (.vite-hooks/pre-push) refuses anything else. GitHub runs the same checks again.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

/** Which of the slower checks a change needs, from the files in it. */
export const needed = (files) => {
  const any = (...starts) => files.some((file) => starts.some((start) => file.startsWith(start)));
  const setup = any("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "vite.config.ts");
  const code =
    setup || any("apps/", "packages/", "scripts/", ".github/", ".vite-hooks/", "install.sh");
  const app = setup || any("apps/gateway/", "apps/web/", "packages/");
  return {
    code,
    app,
    // The gateway with the apps people still have.
    older: setup || any("apps/gateway/", "packages/"),
    desktop: setup || any("apps/desktop/", "apps/web/"),
  };
};

const passed = () => path.resolve(root, git("rev-parse", "--git-path", "open-bot-ready"));
const treeOf = (commit) => git("rev-parse", `${commit}^{tree}`);
export const isReady = (commit) => {
  try {
    return fs.readFileSync(passed(), "utf8").split("\n").includes(treeOf(commit));
  } catch {
    return false;
  }
};

/** Runs a check; what it says is only shown when it fails. */
const run = (name, command, ...args) =>
  new Promise((done, fail) => {
    const started = Date.now();
    const child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (part) => (said += part));
    child.once("error", fail);
    child.once("exit", (code) => {
      const took = `${Math.round((Date.now() - started) / 1000)} s`;
      if (code === 0) {
        console.log(`  ok    ${name} (${took})`);
        return done();
      }
      console.log(`  FAIL  ${name} (${took})\n${said.trim().split("\n").slice(-60).join("\n")}`);
      fail(new Error(name));
    });
  });

async function main() {
  if (git("status", "--porcelain")) {
    console.log("Commit first: what's checked has to be exactly what's pushed.");
    return 1;
  }
  const files = git("diff", "--name-only", "origin/main...HEAD").split("\n").filter(Boolean);
  const { code, app, older, desktop } = needed(files);
  const pnpm = (name, ...args) => run(name, "pnpm", ...args);
  const all = (checks) => Promise.allSettled(checks);
  // The quick ones together; then what opens browsers, one at a time, or they starve each other.
  const steps = [
    [
      () => pnpm("format", "run", "fmt:check"),
      ...(code
        ? [
            () => pnpm("lint", "run", "lint"),
            () => pnpm("types", "run", "typecheck"),
            () => pnpm("tests", "run", "test"),
          ]
        : []),
    ],
    app || desktop ? [() => pnpm("web app builds", "--filter", "@open-bot/web", "build")] : [],
    app ? [() => pnpm("the app, in a browser", "run", "verify")] : [],
    older ? [() => pnpm("Stable's app on this gateway", "run", "verify:older")] : [],
    desktop
      ? [
          async () => {
            await pnpm("desktop app builds", "--filter", "@open-bot/desktop", "exec", "vp", "pack");
            await pnpm("the desktop app", "run", "verify:desktop");
          },
        ]
      : [],
  ];
  if (older) execFileSync("git", ["fetch", "-q", "origin", "stable"], { cwd: root });
  for (const step of steps) {
    const results = await all(step.map((start) => start()));
    if (results.some((r) => r.status === "rejected")) {
      console.log("Not ready.");
      return 1;
    }
  }
  if (git("status", "--porcelain")) {
    console.log("The checks changed files here. Look at them, commit, and run this again.");
    return 1;
  }
  fs.appendFileSync(passed(), `${treeOf("HEAD")}\n`);
  console.log("Ready to push.");
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(await main());
