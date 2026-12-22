// Runs the real desktop app and checks that its window follows the app's Light / Dark setting, not
// the system's: the OS draws the window bar from Electron's native theme, and pages see that same
// theme as prefers-color-scheme. On a Mac also that closing the window only puts it away, that
// opening the app again brings it back rather than starting a second one, and that it remembers
// where it was.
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

const launch = (...args) =>
  spawn(
    electron,
    [
      here,
      "--no-sandbox",
      // Draws to nowhere: no display needed, and nothing pops up on yours.
      ...(process.platform === "linux" ? ["--ozone-platform=headless"] : []),
      "--disable-gpu",
      `--user-data-dir=${userData}`,
      ...args,
    ],
    { stdio: "ignore" },
  );
const start = async () => {
  const child = launch(
    `--remote-debugging-port=${PORT}`,
    "--remote-allow-origins=*",
    `--inspect=${PORT + 1}`,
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
const place = () => [screenX, screenY, outerWidth, outerHeight].join(" ");
const native = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** The window's theme once it's `theme`, or what it's stuck on. How long it takes depends on the machine. */
const follows = (page, theme) => becomes(page, native, theme);
/** Runs a function in Electron's main process, which is given the app's window. */
const inMain = async (fn) => {
  const [target] = await (await fetch(`http://127.0.0.1:${PORT + 1}/json`)).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const next = (event) => new Promise((done) => ws.addEventListener(event, done, { once: true }));
  await next("open");
  const window = `process.mainModule.require("electron").BrowserWindow.getAllWindows()[0]`;
  const expression = `(${fn})(${window})`;
  const params = { expression, returnByValue: true };
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params }));
  const { data } = await next("message");
  ws.close();
  return JSON.parse(data).result.result.value;
};
/** What `read` says in the page once it's `wanted`, or what it's stuck on. */
const becomes = async (page, read, wanted) => {
  let now = null;
  for (let i = 0; i < 100 && now !== wanted; i++) {
    await sleep(100);
    now = await page.run(read).catch(() => null); // between two pages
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
  const wanted = "140 90 900 640";
  if (process.platform === "darwin") {
    const seen = async (wanted) => {
      let now = null;
      for (let i = 0; i < 50 && now !== wanted; i++) {
        await sleep(100);
        now = (await inMain((w) => w?.isVisible())) ? "on screen" : "put away";
      }
      return now;
    };
    await app.page.run(() => (resizeTo(900, 640), moveTo(140, 90)));
    is("moved, the window is at", await becomes(app.page, place, wanted), wanted);
    await inMain((w) => w.close());
    is("closed, it's only", await seen("put away"), "put away");
    const second = launch();
    const gone = new Promise((done) => second.once("exit", () => done("gone")));
    is("a second app is soon", await Promise.race([gone, sleep(10_000)]), "gone");
    second.kill();
    is("and the window is", await seen("on screen"), "on screen");
  }
  await sleep(1000); // the setting is on its way to the disk
  await app.stop();
  app = await start();
  is("after a restart, the window is still", await app.page.run(native), "dark");
  await sleep(1000);
  is("and once the app has loaded", await app.page.run(native), "dark");
  if (process.platform === "darwin")
    is("at the same place", await becomes(app.page, place, wanted), wanted);
} finally {
  await app.stop();
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
