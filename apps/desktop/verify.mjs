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

let failed = 0;
const is = (what, actual, wanted) => {
  if (actual !== wanted) failed++;
  console.log(`  ${actual === wanted ? "ok   " : "FAIL "} ${what}: ${actual}`);
};
let app = await start();
try {
  for (const theme of ["dark", "light", "dark"]) {
    await app.page.run((t) => window.openBot.setTheme(t), theme);
    // The page hears of it from the window a moment after; how long depends on the machine.
    await app.page
      .until(
        "the window follows",
        (query) => matchMedia(query).matches,
        `(prefers-color-scheme: ${theme})`,
      )
      .catch(() => {});
    is(`set to ${theme}, the window is`, await app.page.run(native), theme);
  }
  await app.stop();
  app = await start();
  is("after a restart, the window is still", await app.page.run(native), "dark");
} finally {
  await app.stop();
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
