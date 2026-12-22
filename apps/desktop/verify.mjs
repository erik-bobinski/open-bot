// Runs the real desktop app and checks that its window follows the app's Light / Dark setting, not
// the system's: the OS draws the window bar from Electron's native theme, and pages see that same
// theme as prefers-color-scheme.
//
//   pnpm run verify:desktop         build first: the web app, then `vp pack` here
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { attach, pagesOn } from "../gateway/verify/browser.mjs";

const here = import.meta.dirname;
const electron = createRequire(import.meta.url)("electron");
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-verify-desktop-"));
const PORT = 9333;

const start = async () => {
  const child = spawn(
    electron,
    [
      here,
      "--no-sandbox",
      // Draws to nowhere: no display needed, and nothing pops up on yours.
      ...(process.platform === "linux" ? ["--ozone-platform=headless"] : []),
      "--disable-gpu",
      `--user-data-dir=${userData}`,
      `--remote-debugging-port=${PORT}`,
      "--remote-allow-origins=*",
    ],
    { stdio: "ignore" },
  );
  const page = await attach((await pagesOn(PORT))[0]);
  await page.until("the app loads", () => typeof window.openBot?.setTheme === "function");
  const stop = async () => {
    page.close();
    const gone = new Promise((done) => child.once("exit", done));
    child.kill();
    await gone;
  };
  return { page, stop };
};
const native = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** The window's theme once it's `theme`, or what it's stuck on. How long it takes depends on the machine. */
const follows = async (page, theme) => {
  let now = null;
  for (let i = 0; i < 100 && now !== theme; i++) {
    await sleep(100);
    now = await page.run(native).catch(() => null); // between two pages
  }
  return now;
};

let failed = 0;
const is = (what, actual, wanted) => {
  if (actual !== wanted) failed++;
  console.log(`  ${actual === wanted ? "ok   " : "FAIL "} ${what}: ${actual}`);
};
let app = await start();
try {
  for (const theme of ["dark", "light", "dark"]) {
    // As the app keeps it (Settings → Theme): it applies its own setting whenever it loads, so one
    // given to the window alone would be put back.
    await app.page.run((t) => {
      localStorage.setItem("open-bot.theme", JSON.stringify(t));
      setTimeout(() => location.reload(), 0);
    }, theme);
    is(`set to ${theme}, the window is`, await follows(app.page, theme), theme);
  }
  await sleep(1000); // the setting is on its way to the disk
  await app.stop();
  app = await start();
  is("after a restart, the window is still", await app.page.run(native), "dark");
  await sleep(1000);
  is("and once the app has loaded", await app.page.run(native), "dark");
} finally {
  await app.stop();
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
