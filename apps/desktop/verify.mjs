// Runs the real desktop app, on a gateway with sample chats, and checks what a browser can't show:
// - the window follows the app's Light / Dark setting, not the system's: the OS draws its window
//   buttons and menus from Electron's native theme, and pages see that same theme as
//   prefers-color-scheme;
// - nothing in the app ends up under those buttons, which sit on top of it (there's no title bar): at
//   the top right on Windows and Linux, at the top left on a Mac;
// - on a Mac, closing the window only puts it away, opening the app again brings it back rather than
//   starting a second one, and it remembers where it was.
//
//   pnpm run verify:desktop         build first: the web app, then `vp pack` here
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { attach, pagesOn } from "../gateway/verify/browser.mjs";

const here = import.meta.dirname;
const electron = createRequire(import.meta.url)("electron");
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-verify-desktop-"));
const PORT = 9333;
const INSPECT = 9335;
const mac = process.platform === "darwin";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Its own gateway, with sample chats.
const gatewayDir = path.join(here, "../gateway");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-verify-desktop-gateway-"));
const seeded = JSON.parse(
  execFileSync("node", ["verify/seed.ts", dataDir], { cwd: gatewayDir, encoding: "utf8" }),
);
const GATEWAY = "http://127.0.0.1:9334";
const gateway = spawn(
  "node",
  ["src/bin.ts", "serve", "--host", "127.0.0.1", "--port", "9334", "--data-dir", dataDir],
  { cwd: gatewayDir, stdio: "ignore" },
);
process.once("exit", () => gateway.kill());
for (let i = 0; i < 150; i++) {
  if (
    await fetch(`${GATEWAY}/health`).then(
      (r) => r.ok,
      () => false,
    )
  )
    break;
  await sleep(100);
}

/**
 * Linux: a screen of its own, so nothing pops up on yours, from labwc (as on bots' desktops). Electron's
 * own `--ozone-platform=headless` crashes when the window buttons are drawn over the page.
 */
const startScreen = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-verify-screen-"));
  const name = path.join(dir, "name");
  fs.writeFileSync(
    path.join(dir, "autostart"),
    `echo "$WAYLAND_DISPLAY" > '${name}.new' && mv '${name}.new' '${name}'\n`,
  );
  const child = spawn("labwc", ["-C", dir], {
    stdio: "ignore",
    env: {
      ...process.env,
      WLR_BACKENDS: "headless",
      WLR_RENDERER: "pixman",
      WLR_LIBINPUT_NO_DEVICES: "1",
      XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? dir,
    },
  });
  let missing = false;
  child.once("error", () => (missing = true));
  process.once("exit", () => child.kill());
  for (let i = 0; i < 200 && !missing && !fs.existsSync(name); i++) await sleep(50);
  if (!fs.existsSync(name)) {
    console.log("On Linux this needs labwc, for a screen to run the app on.");
    process.exit(1);
  }
  const env = {
    WAYLAND_DISPLAY: fs.readFileSync(name, "utf8").trim(),
    XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? dir,
  };
  const stop = () => {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { env, stop };
};
const screen = process.platform === "linux" ? await startScreen() : { env: {}, stop: () => {} };

const launch = (...args) =>
  spawn(
    electron,
    [
      here,
      "--no-sandbox",
      ...(process.platform === "linux" ? ["--ozone-platform=wayland"] : []),
      "--disable-gpu",
      `--user-data-dir=${userData}`,
      ...args,
    ],
    {
      stdio: "ignore",
      env: {
        ...process.env,
        ...screen.env,
        OPEN_BOT_URL: GATEWAY,
        OPEN_BOT_TOKEN: fs.readFileSync(path.join(dataDir, "token"), "utf8").trim(),
      },
    },
  );
const start = async () => {
  const child = launch(
    `--remote-debugging-port=${PORT}`,
    "--remote-allow-origins=*",
    `--inspect=${INSPECT}`,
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

/** What `read` gives once it's `wanted`, or what it's stuck on. How long it takes depends on the machine. */
const becomes = async (read, wanted) => {
  let now = null;
  for (let i = 0; i < 100 && now !== wanted; i++) {
    await sleep(100);
    now = await read().catch(() => null); // between two pages
  }
  return now;
};
/** Runs a function in Electron's main process, which is given the app's window. */
const inMain = async (fn) => {
  const [target] = await (await fetch(`http://127.0.0.1:${INSPECT}/json`)).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const next = (event) => new Promise((done) => ws.addEventListener(event, done, { once: true }));
  await next("open");
  const window = `process.mainModule.require("electron").BrowserWindow.getAllWindows()[0]`;
  const params = { expression: `(${fn})(${window})`, returnByValue: true };
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params }));
  const { data } = await next("message");
  ws.close();
  return JSON.parse(data).result.result.value;
};

let failed = 0;
const is = (what, actual, wanted) => {
  if (actual !== wanted) failed++;
  console.log(`  ${actual === wanted ? "ok   " : "FAIL "} ${what}: ${actual}`);
};
/** Opens everything that reaches the top corners, in wide and narrow windows. */
async function underButtons(page) {
  const press = (label) =>
    page.until(
      `"${label}" is there`,
      (l) => {
        const button = [...document.querySelectorAll("button")].find(
          (b) => b.getAttribute("aria-label")?.startsWith(l) && b.getClientRects().length > 0,
        );
        button?.click();
        return Boolean(button);
      },
      label,
    );
  /** What the window buttons cover that can be clicked. */
  const covered = () =>
    page.run(() => {
      const free = navigator.windowControlsOverlay.getTitlebarAreaRect();
      if (!navigator.windowControlsOverlay.visible || !free.height) return ["(no window buttons)"];
      return [...document.querySelectorAll("button, a, input, [role=tab]")].flatMap((el) => {
        const r = el.getBoundingClientRect();
        const y = Math.max(r.top, 0);
        if (y >= free.height - 1 || r.bottom <= 1 || r.width >= innerWidth) return [];
        const under = [
          [Math.max(r.left, 0), Math.min(r.right, free.left)],
          [Math.max(r.left, free.right), Math.min(r.right, innerWidth)],
        ].some(([from, to]) => {
          if (to <= from + 1) return false;
          // In the way of what's shown there, or itself behind something else?
          const top = document.elementFromPoint(
            (from + to) / 2,
            (y + Math.min(r.bottom, free.height)) / 2,
          );
          return el.contains(top);
        });
        return under ? [el.getAttribute("aria-label") ?? el.textContent.trim()] : [];
      });
    });
  for (const width of [1200, 900, 700, 400]) {
    await page.run((w) => window.resizeTo(w, 640), width);
    await page.until("the window has that size", (w) => innerWidth === w, width);
    await page.run((id) => {
      localStorage.setItem("open-bot.detailsOpen", "false");
      location.hash = `thread=${id}`;
      setTimeout(() => location.reload(), 0);
    }, seeded.long);
    await sleep(500);
    await page.until("the chat shows", () => document.querySelector(".chat-header") !== null);
    const found = [];
    const look = async (where) => {
      await sleep(350); // slid in
      for (const what of await covered()) found.push(`"${what}" (${where})`);
    };
    await look("chat");
    if (await page.run(() => document.querySelector('[aria-label="Show details"]') !== null))
      await press("Show details");
    await look("details");
    await press("Close details");
    if (width < 768) {
      await press("Open sidebar");
      await look("sidebar");
    }
    await press("Settings");
    await look("settings");
    await press("Close settings");
    if (width < 768) await page.key("Escape", "Escape", 27);
    await press("Open computer");
    // Computers have longer names than this one's, maybe. (Once it has the real one.)
    await page.until("its name shows", () => {
      const name = document.querySelector('[aria-label^="Desktop:"] span');
      if (!name || name.textContent.endsWith("· gateway")) return false;
      name.textContent = "My desktop · a-computer-with-quite-a-long-name";
      return true;
    });
    await look("computer");
    await press("Close computer");
    is(
      `${width} px wide, under the window buttons there's`,
      found.join(", ") || "nothing",
      "nothing",
    );
  }
}

async function navigation(page) {
  const chat = () => page.run(() => document.querySelector(".chat-header")?.innerText);
  for (const name of ["Alice", "Bob", "Cody"]) {
    await page.until(
      "the row for " + name,
      (n) => {
        const row = [...document.querySelectorAll("[data-drag-handle]")].find((b) =>
          b.innerText.startsWith(n),
        );
        row?.click();
        return Boolean(row);
      },
      name,
    );
    is("opened the chat with", await becomes(chat, name), name);
  }
  await inMain((w) => w.emit("app-command", { preventDefault() {} }, "browser-backward"));
  is("the Back command opens", await becomes(chat, "Bob"), "Bob");
  await inMain((w) => w.emit("app-command", { preventDefault() {} }, "browser-forward"));
  is("the Forward command opens", await becomes(chat, "Cody"), "Cody");
  const start = await page.run(() => performance.timeOrigin);
  for (const [button, name] of [
    ["back", "Bob"],
    ["back", "Alice"],
    ["forward", "Bob"],
    ["forward", "Cody"],
    ["forward", "Cody"],
  ]) {
    await page.sideButton(button);
    is(`the mouse goes ${button} to`, await becomes(chat, name), name);
  }
  is("the app stayed loaded", (await page.run(() => performance.timeOrigin)) === start, true);
}

let app = await start();
try {
  for (const theme of ["dark", "light", "dark"]) {
    // As the app keeps it (Settings → Theme): it applies its own setting whenever it loads, so one
    // given to the window alone would be put back.
    await app.page.run((t) => {
      localStorage.setItem("open-bot.theme", JSON.stringify(t));
      setTimeout(() => location.reload(), 0);
    }, theme);
    is(`set to ${theme}, the window is`, await becomes(() => app.page.run(native), theme), theme);
  }
  const wanted = "140 90 900 640";
  if (mac) {
    const seen = async () => ((await inMain((w) => w?.isVisible())) ? "on screen" : "put away");
    await app.page.run(() => (resizeTo(900, 640), moveTo(140, 90)));
    is("moved, the window is at", await becomes(() => app.page.run(place), wanted), wanted);
    await inMain((w) => w.close());
    is("closed, it's only", await becomes(seen, "put away"), "put away");
    const second = launch();
    const gone = new Promise((done) => second.once("exit", () => done("gone")));
    is("a second app is soon", await Promise.race([gone, sleep(10_000)]), "gone");
    second.kill();
    is("and the window is", await becomes(seen, "on screen"), "on screen");
  }
  await sleep(1000); // the setting is on its way to the disk
  await app.stop();
  app = await start();
  is("after a restart, the window is still", await app.page.run(native), "dark");
  await sleep(1000);
  is("and once the app has loaded", await app.page.run(native), "dark");
  if (mac) is("at the same place", await becomes(() => app.page.run(place), wanted), wanted);
  await navigation(app.page);
  await underButtons(app.page);
} finally {
  await app.stop();
  gateway.kill();
  screen.stop();
  await sleep(300);
  for (const dir of [userData, dataDir])
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
process.exit(failed ? 1 : 0);
