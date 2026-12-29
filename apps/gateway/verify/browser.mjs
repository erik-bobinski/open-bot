// A headless Chromium driven over its DevTools protocol, with no dependencies: open a page, run
// code in it, use the mouse and keyboard, take screenshots and read their pixels.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const findBrowser = () => {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const dir of (process.env.PATH ?? "").split(path.delimiter))
    for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"])
      if (fs.existsSync(path.join(dir, name))) return path.join(dir, name);
  // A Mac has its browsers as apps, not on PATH.
  for (const name of ["Google Chrome", "Chromium"])
    for (const dir of ["/Applications", path.join(os.homedir(), "Applications")]) {
      const app = path.join(dir, `${name}.app/Contents/MacOS/${name}`);
      if (fs.existsSync(app)) return app;
    }
  throw new Error("No Chromium or Chrome found (set CHROME_PATH).");
};

/** Connects to a DevTools page target. Works for Electron windows too (desktop.mjs). */
export async function attach(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    ws.addEventListener("open", done, { once: true });
    ws.addEventListener("error", () => fail(new Error("DevTools refused")), { once: true });
  });
  let nextId = 0;
  const waiting = new Map();
  /** Uncaught errors and console.error calls: a check fails when there are any. */
  const errors = [];
  ws.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id) {
      const { done, fail } = waiting.get(msg.id);
      waiting.delete(msg.id);
      return msg.error ? fail(new Error(msg.error.message)) : done(msg.result);
    }
    if (msg.method === "Runtime.exceptionThrown")
      errors.push(msg.params.exceptionDetails.exception?.description ?? "uncaught error");
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error")
      errors.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
  });
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = ++nextId;
      const late = setTimeout(() => fail(new Error(`${method} got no answer in 10 s`)), 10_000);
      const settle = (then) => (value) => {
        clearTimeout(late);
        then(value);
      };
      waiting.set(id, { done: settle(done), fail: settle(fail) });
      ws.send(JSON.stringify({ id, method, params }));
    });
  await send("Runtime.enable");
  await send("Page.enable");

  const mouse = (type, x, y, more = {}) =>
    send("Input.dispatchMouseEvent", { type, x, y, ...more });
  const page = {
    errors,
    send,
    close: () => ws.close(),
    /** Runs a function in the page; its result comes back. */
    run: async (fn, ...args) => {
      const { result, exceptionDetails } = await send("Runtime.evaluate", {
        expression: `(${fn})(...${JSON.stringify(args)})`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails)
        throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    },
    /** Waits until `fn` returns something truthy in the page, and returns it. */
    until: async (what, fn, ...args) => {
      // GitHub's machines are small, and have the most to do at once.
      for (let i = 0; i < (process.env.CI ? 400 : 100); i++) {
        const value = await page.run(fn, ...args);
        if (value) return value;
        await sleep(100);
      }
      throw new Error(`Never happened: ${what}`);
    },
    goto: (url) => send("Page.navigate", { url }),
    wheel: (x, y, deltaY) => mouse("mouseWheel", x, y, { deltaX: 0, deltaY }),
    sideButton: async (button) => {
      const click = { button, clickCount: 1 };
      await mouse("mousePressed", 100, 180, { ...click, buttons: button === "back" ? 8 : 16 });
      await mouse("mouseReleased", 100, 180, click);
    },
    click: async (x, y) => {
      const left = { button: "left", clickCount: 1 };
      await mouse("mouseMoved", x, y);
      await mouse("mousePressed", x, y, { ...left, buttons: 1 });
      await mouse("mouseReleased", x, y, left);
    },
    /** A key press as a person's keyboard makes it: which key, and the character it types. */
    key: async (code, key, keyCode, { shift = false, ctrl = false, mod = false } = {}) => {
      // `mod`: the one the app's shortcuts use, Cmd on a Mac.
      const mac = process.platform === "darwin";
      const modifiers = (shift ? 8 : 0) + (ctrl || (mod && !mac) ? 2 : 0) + (mod && mac ? 4 : 0);
      const event = { code, key, windowsVirtualKeyCode: keyCode, modifiers };
      const text = key.length === 1 && !ctrl && !mod ? { text: key } : {};
      await send("Input.dispatchKeyEvent", { type: "keyDown", ...event, ...text });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
    },
    screenshot: async (file) => {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      if (file) fs.writeFileSync(file, Buffer.from(data, "base64"));
      return data;
    },
    /** The colours on screen at some points, as [r, g, b]. */
    pixels: async (points) => {
      const data = await page.screenshot();
      return page.run(
        async (png, at) => {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext("2d");
          context.drawImage(image, 0, 0);
          const scale = image.width / innerWidth;
          return at.map(([x, y]) =>
            Array.from(
              context
                .getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1)
                .data.slice(0, 3),
            ),
          );
        },
        data,
        points,
      );
    },
  };
  return page;
}

/** The page targets a DevTools port has, once it's up. */
export async function pagesOn(port) {
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const pages = list.filter((t) => t.type === "page");
      if (pages.length) return pages;
    } catch {
      // not listening yet
    }
    await sleep(100);
  }
  throw new Error(`Nothing to attach to on port ${port}.`);
}

// However this ends: a script that crashes would leave its browsers running, and 60 MB each in the
// temp folder.
const open = new Set();
process.once("exit", () => open.forEach((end) => end()));

export async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-verify-chrome-"));
  // Chromium leaves folders in the temp folder too: on Linux they go in the profile, and with it. (On a
  // Mac the path to its socket would get too long.)
  const env = process.platform === "linux" ? { ...process.env, TMPDIR: profile } : process.env;
  const child = spawn(
    findBrowser(),
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--hide-scrollbars",
      "--remote-debugging-port=0",
      "--remote-allow-origins=*",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"], env, detached: true },
  );
  let log = "";
  child.stderr.on("data", (part) => (log = (log + part).slice(-1024)));
  const gone = new Promise((done) => child.once("exit", done));
  /** Its helpers too, which would write to the profile once more after it's deleted. */
  const end = () => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // they've all ended
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  };
  open.add(end);
  const portFile = path.join(profile, "DevToolsActivePort");
  /** Once it's all there: for a moment the file is empty. */
  const portIn = () => {
    const [port, ...rest] = fs.existsSync(portFile)
      ? fs.readFileSync(portFile, "utf8").split("\n")
      : [];
    return rest.length ? port : null;
  };
  let port = null;
  for (let i = 0; i < 300 && !(port = portIn()); i++) {
    const exit = child.signalCode ?? child.exitCode;
    if (exit !== null) throw new Error(`Browser exited (${exit}) during startup. ${log.trim()}`);
    await sleep(100);
  }
  if (!port) {
    child.kill();
    throw new Error(`The browser didn't start in 30 s. ${log.trim()}`);
  }
  return {
    /** A new tab, without animations unless `motion`. `init` runs before the page's own scripts. */
    open: async ({
      url,
      width = 1200,
      height = 800,
      theme = "dark",
      init = "",
      motion = false,
    }) => {
      const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
      const page = await attach(await res.json());
      await page.send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await page.send("Emulation.setEmulatedMedia", {
        features: [
          { name: "prefers-color-scheme", value: theme },
          { name: "prefers-reduced-motion", value: motion ? "no-preference" : "reduce" },
        ],
      });
      if (init) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: init });
      await page.goto(url);
      return page;
    },
    close: async () => {
      child.kill();
      await gone;
      end();
      open.delete(end);
    },
  };
}
