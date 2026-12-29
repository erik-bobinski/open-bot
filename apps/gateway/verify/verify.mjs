// Checks the real app, not its parts: starts a gateway from this checkout with sample chats, opens
// the web app it serves in a headless browser, and looks at what's on screen, in dark and light.
//
//   pnpm run verify                 build the web app first: pnpm --filter @open-bot/web build
//   pnpm run verify -- --live       the running gateway on this machine instead, looking only:
//                                   it's up, on this commit, serving this build, and the app loads
//
// Screenshots go to verify-output/. Exits 1 when a check fails.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PRINTING_KEYS } from "../../../packages/contracts/src/keyboard.ts";
import { PLAIN, PHRASE_MS, WITTY } from "../../../packages/client/src/state/phrases.ts";
import { launch } from "./browser.mjs";
import { keyPages } from "./keyPage.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const out = path.join(root, "verify-output");
const live = process.argv.includes("--live");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const results = [];
const check = async (name, run) => {
  const started = Date.now();
  try {
    await run();
    results.push(true);
    console.log(`  ok    ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    results.push(false);
    // "fetch failed" by itself says nothing.
    const why = error.cause ? ` (${error.cause.code ?? error.cause.message})` : "";
    console.log(`  FAIL  ${name}\n        ${error.message}${why}`);
  }
};
const expect = (ok, message) => {
  if (!ok) throw new Error(message);
};

/** A page signed in to `gateway`. */
const connected = (gateway, token) =>
  `if (location.origin === ${JSON.stringify(gateway)}) localStorage.setItem("open-bot.connection", ${JSON.stringify(
    JSON.stringify({ url: gateway, token }),
  )});`;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/**
 * The desktops bring a browser each. A small machine (GitHub's has 4 cores) takes them after the
 * rest: everything at once, and browsers don't start in time.
 */
const atOnce = os.availableParallelism() >= 8;
const SHIFT_KEY = { code: "ShiftLeft", key: "Shift", windowsVirtualKeyCode: 16 };
/** Whether this machine can run bots' own desktops. */
const hasDesktops = () =>
  process.platform === "linux" &&
  ["labwc", "sway"].some((name) =>
    process.env.PATH.split(path.delimiter).some((dir) => fs.existsSync(path.join(dir, name))),
  );

/** The chat's scroller, in the page. */
const SCROLLER = `[...document.querySelectorAll("div")].find((d) => d.className.includes?.("scroll-pt-"))`;

const cleanups = [];
const cleanUp = async () => {
  for (const undo of cleanups.splice(0).reverse()) await undo();
};
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => void cleanUp().then(() => process.exit(1)));
/** A browser of its own: Chromium only draws the tab in front, so parallel checks can't share. */
const newBrowser = async () => {
  const browser = await launch();
  cleanups.push(browser.close);
  return browser;
};
try {
  await (live ? verifyLive() : verifyBuild());
} catch (error) {
  results.push(false);
  console.log(`  FAIL  ${error.message}`);
} finally {
  await cleanUp();
}
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `${failed} of ${results.length} failed` : `all ${results.length} passed`);
process.exit(failed ? 1 : 0);

async function verifyBuild() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-verify-"));
  const seeded = JSON.parse(
    execFileSync("node", ["apps/gateway/verify/seed.ts", dataDir], { cwd: root, encoding: "utf8" }),
  );
  followTrack(dataDir);
  const port = await freePort();
  const gateway = `http://127.0.0.1:${port}`;
  // Bots on Codex get the stand-in agent, so they can answer here without anyone's subscription.
  const bin = path.join(dataDir, "bin");
  fs.mkdirSync(bin);
  const standIn = path.join(root, "apps/gateway/verify/standInAgent.mjs");
  fs.writeFileSync(
    path.join(bin, "codex"),
    `#!/bin/sh\nexec "${process.execPath}" "${standIn}" "$@"\n`,
    { mode: 0o755 },
  );
  // Claude's limits, as from someone's proxy with two accounts.
  const usage = path.join(bin, "claude-usage");
  const account = (name, used) => ({
    name,
    windows: [
      { label: "5-hour limit", usedPercent: used, resetsAt: Date.now() + 3 * 3_600_000 },
      { label: "Weekly limit", usedPercent: 65, resetsAt: Date.now() + 3 * 86_400_000 },
    ],
  });
  const accounts = JSON.stringify([account("Work", 26), account("Home", 93)]);
  fs.writeFileSync(usage, `#!/bin/sh\necho '${accounts}'\n`, { mode: 0o755 });
  const token = await serve(dataDir, port, {
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    OPEN_BOT_CLAUDE_USAGE: usage,
  });
  const app = { gateway, token, init: connected(gateway, token), seeded, dataDir };
  await Promise.all([
    themeChecks(app, "dark"),
    themeChecks(app, "light"),
    layoutChecks(app),
    cardChecks(app),
    talkChecks(app),
    workingChecks(app).then(() => fileChecks(app)), // in the same chat
    nameChecks(app),
    deviceChecks(app),
    firstRunChecks(),
    sendChecks(app),
    searchChecks(app),
    navigationChecks(app),
    failureChecks(app),
    ruleChecks(app),
    updateChecks(app),
    ...(atOnce ? [keyboardChecks(app)] : []),
  ]);
  if (!atOnce) await keyboardChecks(app);
}

/** Runs this checkout's gateway on a data dir until the end, and returns its token once it's up. */
async function serve(dataDir, port, env = {}) {
  const log = fs.openSync(path.join(out, `gateway-${port}.log`), "w");
  const server = spawn(
    "node",
    [
      "apps/gateway/src/bin.ts",
      "serve",
      ...["--host", "127.0.0.1"],
      ...["--port", String(port)],
      ...["--data-dir", dataDir],
    ],
    { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "ignore", log] },
  );
  cleanups.push(async () => {
    const gone = new Promise((done) => server.once("exit", done));
    server.kill();
    await gone;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  await up(`http://127.0.0.1:${port}`);
  return fs.readFileSync(path.join(dataDir, "token"), "utf8").trim();
}

/** What someone sees right after setting Open Bot up: no bots yet. */
async function firstRunChecks() {
  await check("a new gateway says what a bot is, and how to make one", async () => {
    const port = await freePort();
    const gateway = `http://127.0.0.1:${port}`;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "open-bot-verify-new-"));
    const init = connected(gateway, await serve(dataDir, port));
    const browser = await newBrowser();
    // Before it's connected: what to do without a gateway, in one line.
    const before = await browser.open({ url: gateway, theme: "dark" });
    await before.until("the connect screen says how to get a gateway", () =>
      document.body?.innerText.includes("/install.sh | sh"),
    );
    await before.screenshot(path.join(out, "connect-screen.png"));
    before.close();
    const page = await browser.open({ url: gateway, init, theme: "dark" });
    const said = await page.until("the first screen shows", () => {
      const button = [...document.querySelectorAll("button")].find((b) =>
        /^Create (your first )?bot$/.test(b.textContent.trim()),
      );
      return button && document.body.innerText;
    });
    await page.screenshot(path.join(out, "first-run.png"));
    expect(said.includes("by itself"), "it doesn't say bots work by themselves");
    page.close();
  });
}

/**
 * Typing on a bot's computer: every key and character (keyboard.ts), and Take control through the
 * app itself. Needs what bot desktops need; GitHub's checks have it, so there it can't be skipped.
 */
async function keyboardChecks(app) {
  // Four desktops with a browser each: a small machine does this one's after the others'.
  const inApp = atOnce ? typingChecks(app) : null;
  const typed = spawn("node", ["apps/gateway/verify/keyboard.ts"], { cwd: root });
  let said = "";
  for (const stream of [typed.stdout, typed.stderr]) stream.on("data", (part) => (said += part));
  const code = await new Promise((done) => typed.once("exit", done));
  await (inApp ?? typingChecks(app));
  if (code === 2 && !process.env.CI) return console.log(`  skip  a bot's computer: ${said.trim()}`);
  await check("a bot's computer gets every key and character", () =>
    expect(code === 0, said.trim().replaceAll("\n", "\n        ")),
  );
}

async function typingChecks(app) {
  if (!process.env.CI && !hasDesktops()) return; // keyboardChecks says so
  await check("Take control types what you type", async () => {
    const pages = await keyPages();
    cleanups.push(pages.close);
    const there = pages.page("control");
    const page = await openChat(await newBrowser(), app, app.seeded.computer, {});
    const click = (label) =>
      page.until(
        `"${label}" can be clicked`,
        (l) => {
          const button = [...document.querySelectorAll("button")].find(
            (b) => (b.getAttribute("aria-label") ?? b.textContent).trim() === l && !b.disabled,
          );
          button?.click();
          return Boolean(button);
        },
        label,
      );
    /** Types on this side with a US keyboard. */
    const type = async (text) => {
      for (const char of text) {
        const found = PRINTING_KEYS.find(
          ([, , plain, shifted]) => char === plain || char === shifted,
        );
        const shift = char !== found[2];
        if (shift)
          await page.send("Input.dispatchKeyEvent", {
            type: "keyDown",
            ...SHIFT_KEY,
            modifiers: 8,
          });
        await page.key(found[0], char, 0, { shift });
        if (shift) await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...SHIFT_KEY });
      }
    };
    await click("Open computer");
    await click("Take control");
    await click("More");
    await click("Browser");
    // The address bar has the keyboard in a new window; the address needs ":", "." and "/". How long
    // the window takes to open depends on the machine: until it's there, this goes nowhere.
    let opened;
    for (let i = 0; i < 10 && !opened; i++) {
      await sleep(2000);
      const ctrl = { code: "ControlLeft", key: "Control", windowsVirtualKeyCode: 17 };
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", ...ctrl, modifiers: 2 });
      await page.key("KeyL", "l", 76, { ctrl: true });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...ctrl });
      await type(there.address);
      await page.key("Enter", "Enter", 13);
      opened = await there.until(() => true, 2000);
    }
    await page.screenshot(path.join(out, "computer.png"));
    expect(opened, "the address typed into the bot's browser didn't open (see computer.png)");
    // A maximized browser's title bar is dark right to the end; the wallpaper behind it is light.
    const screen = await page.run(() =>
      document.querySelector("[data-screen]").getBoundingClientRect().toJSON(),
    );
    const bar = [0.82, 0.86, 0.9, 0.94].map((part) => [
      screen.left + screen.width * part,
      screen.top + 5,
    ]);
    const seen = await page.pixels(bar);
    expect(
      seen.every(([r]) => r < 90),
      `the browser's title bar stops short: toward its right end it's ${seen.map((c) => `rgb(${c})`).join(", ")} (see computer.png)`,
    );
    // The page is there before its window has the keyboard: what's typed until then goes nowhere.
    expect(
      (await there.until((s) => s.focused, 10_000)).focused,
      "the page never got the keyboard",
    );
    const text = `user.name+tag@example.com ${PRINTING_KEYS.map(([, , a, b]) => a + b).join("")}`;
    await type(text);
    await page.key("KeyE", "é", 0); // what a keyboard with accents gives
    const got = (await there.until((s) => s.value.length > text.length)).value;
    await page.screenshot(path.join(out, "computer.png"));
    expect(got === `${text}é`, `typed ${text}é\n        got   ${got}`);
    expect(!page.errors.length, page.errors.join("\n"));
    page.close();
  });
}

async function openChat(browser, app, id, options) {
  const page = await browser.open({
    url: `${app.gateway}/#thread=${id}`,
    init: app.init,
    ...options,
  });
  await page.until("the chat shows", () => document.querySelector(".chat-header") !== null);
  return page;
}

async function themeChecks(app, theme) {
  const page = await openChat(await newBrowser(), app, app.seeded.long, { theme });
  await page.until("the messages are there", () => document.body.innerText.includes("Answer 14"));

  await check(`${theme}: messages are 16px, on 24px lines`, async () => {
    const sizes = await page.run(() =>
      [...document.querySelectorAll(".bg-bubble-user, .bg-bubble-bot, textarea")].map((el) => {
        const { fontSize, lineHeight } = getComputedStyle(el);
        return `${fontSize}/${lineHeight}`;
      }),
    );
    expect(sizes.length > 2, "there are no messages");
    expect(new Set(sizes).size === 1 && sizes[0] === "16px/24px", `they are ${sizes.join(", ")}`);
  });
  await check(`${theme}: your messages are in the bot's color`, async () => {
    const [yours, text] = await page.run(() => {
      const { backgroundColor, color } = getComputedStyle(
        document.querySelector(".bg-bubble-user"),
      );
      return [backgroundColor, color];
    });
    expect(yours === "rgb(27, 133, 89)", `a green bot's are ${yours}`);
    expect(text === "rgb(255, 255, 255)", `with ${text} text`);
  });
  await check(`${theme}: the neutrals have no tint`, async () => {
    const tinted = await page.run(() => {
      const style = getComputedStyle(document.documentElement);
      const probe = document.body.appendChild(document.createElement("i"));
      const names = [
        "panel",
        "sidebar",
        "board",
        "card",
        "elevated",
        "elevated-hover",
        "bubble-bot",
        "bubble-user",
        "bubble-user-fg",
        "inset",
        "ink",
        "primary",
        "primary-fg",
        "computer-bar",
      ];
      const off = names.filter((name) => {
        probe.style.color = style.getPropertyValue(`--${name}`);
        const [r, g, b] = getComputedStyle(probe).color.match(/\d+/g).map(Number);
        return r !== g || g !== b;
      });
      probe.remove();
      return off;
    });
    expect(!tinted.length, `tinted: ${tinted.join(", ")}`);
  });

  await check(`${theme}: the chat fades out under its header`, async () => {
    const left = await page.run(
      () => document.querySelector(".chat-header").getBoundingClientRect().left,
    );
    await page.run(`() => { const s = ${SCROLLER}; s.scrollTop = s.scrollHeight / 2; }`);
    const x = left + 6; // the gutter beside the messages: just the pane
    const [top, middle, below] = await page.pixels([
      [x, 0],
      [x, 50],
      [x, 200],
    ]);
    // Half black or half white at the top, over a pane that's 20 or 255.
    const end = theme === "dark" ? 10 : 255;
    expect(
      top.every((c) => Math.abs(c - end) <= 2),
      `the top is rgb(${top}), not ${end}`,
    );
    const strongest = await page.run(() => {
      const fade = getComputedStyle(document.querySelector(".chat-header"), "::before");
      return Math.max(
        ...[...fade.backgroundImage.matchAll(/, ([\d.]+)\)/g)].map((m) => Number(m[1])),
      );
    });
    expect(strongest === 0.5, `its strongest is ${strongest}, not 0.5`);
    if (theme === "dark")
      expect(
        middle[0] > top[0] && middle[0] < below[0],
        `no fade: ${top[0]}, ${middle[0]}, ${below[0]}`,
      );
    const under = await page.run(() =>
      [...document.querySelectorAll("p")].some((p) => {
        const r = p.getBoundingClientRect();
        return r.top < 50 && r.bottom > 0;
      }),
    );
    expect(under, "no message runs under the header");
  });

  await check(`${theme}: the header's buttons aren't dimmed by the fade`, async () => {
    const { points, elevated } = await page.run(() => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = "var(--elevated)";
      const elevated = getComputedStyle(probe).color.match(/\d+/g).map(Number);
      probe.remove();
      const buttons = [...document.querySelectorAll(".chat-header button")];
      const boxes = buttons.map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0);
      return { elevated, points: boxes.map((r) => [r.left + 5, r.top + r.height / 2]) };
    });
    for (const [i, color] of (await page.pixels(points)).entries())
      expect(
        color.every((c, n) => Math.abs(c - elevated[n]) <= 3),
        `button ${i + 1} is rgb(${color}), not rgb(${elevated})`,
      );
  });

  await check(`${theme}: the wheel scrolls over the header too`, async () => {
    const at = `() => ${SCROLLER}.scrollTop`;
    const before = await page.run(at);
    const x = await page.run(
      () => document.querySelector(".chat-header").getBoundingClientRect().left + 40,
    );
    await page.wheel(x + 80, 30, -200);
    await page.until("it scrolled", `(was) => ${SCROLLER}.scrollTop < was`, before);
  });

  await check(`${theme}: no errors in the console`, () =>
    expect(!page.errors.length, page.errors.join("\n")),
  );
  await page.screenshot(path.join(out, `chat-${theme}.png`));
  page.close();
}

async function layoutChecks(app) {
  const browser = await newBrowser();
  await check("an update doesn't squeeze the sidebar's footer", async () => {
    const init = `${app.init} window.openBot = { getAppInfo: async () => ({ version: "0.0.1", update: { status: "available", version: "9.9.9" } }), onUpdateState: () => () => {} };`;
    const page = await openChat(browser, app, app.seeded.short, { init });
    const boxes = await page.until("the update button shows", () => {
      const box = (label) =>
        document.querySelector(`[aria-label^="${label}"]`)?.getBoundingClientRect().toJSON();
      const found = { update: box("Update to"), settings: box("Settings") };
      return found.update && found.settings ? found : null;
    });
    expect(boxes.update.bottom <= boxes.settings.top, "it's on the footer's row");
    await page.screenshot(path.join(out, "update.png"));
    page.close();
  });

  await check("a new bot can be made", async () => {
    const page = await openChat(browser, app, app.seeded.short, {});
    const press = (text) =>
      page.until(
        `"${text}" is there`,
        (t) => {
          const button = [...document.querySelectorAll("button, [role=menuitem]")].find((b) =>
            (b.getAttribute("aria-label") ?? b.textContent).trim().startsWith(t),
          );
          button?.click();
          return Boolean(button);
        },
        text,
      );
    await press("New");
    await press("New bot");
    await page.until(
      "the avatars show",
      () => document.querySelectorAll("[aria-label=Creatures] [role=radio]").length >= 16,
    );
    await page.screenshot(path.join(out, "new-bot.png"));
    // They work in the background, so out of the box they don't stop to ask.
    const form = await page.run(() => {
      const dialog = document.querySelector("[role=dialog]");
      const hint = [...dialog.querySelectorAll("*")].findLast((el) =>
        el.textContent.startsWith("This bot can run commands"),
      );
      hint?.scrollIntoView({ block: "center" });
      return dialog.innerText;
    });
    expect(form.includes("Full access"), "a new bot doesn't start with full access");
    expect(form.includes("without asking"), "nothing says it won't ask");
    await page.screenshot(path.join(out, "new-bot-settings.png"));
    await press("Cancel");
    await press("New");
    await page.until("the menu shows", () => document.querySelector("[role=menu]") !== null);
    await page.key("KeyK", "k", 75, { mod: true });
    await page.until(
      "a shortcut closes the menu and does its own thing",
      () =>
        !document.querySelector("[role=menu]") && Boolean(document.querySelector("[role=dialog]")),
    );
    await page.key("Escape", "Escape", 27);
    await page.until("the search closes", () => !document.querySelector("[role=dialog]"));
    for (const name of ["Settings", "Connect apps"]) {
      await page.run((n) => document.querySelector(`button[aria-label="${n}"]`).focus(), name);
      await page.key("Space", " ", 32);
      await page.until(`${name} opens`, () => document.querySelector("[role=dialog]") !== null);
      await page.key("Escape", "Escape", 27);
      await page.until(`${name} closes`, () => !document.querySelector("[role=dialog]"));
      const focused = await page.run(() => document.activeElement.ariaLabel);
      expect(focused === name, `after ${name} the keyboard is on ${focused}`);
    }
    expect(!page.errors.length, page.errors.join("\n"));
    page.close();
  });
}

/** A turn that failed: why, once, and which cron it was when nobody was there. */
async function failureChecks(app) {
  await check("a failed cron says once what went wrong, and which one it was", async () => {
    const page = await openChat(await newBrowser(), app, app.seeded.failed, { theme: "dark" });
    const said = await page.until("the failure shows", () => {
      const text = document.querySelector("main, #root")?.innerText ?? "";
      return text.includes("hit your usage limit") ? text : null;
    });
    await page.screenshot(path.join(out, "failed-cron.png"));
    const times = said.split("hit your usage limit").length - 1;
    expect(times === 1, `it says so ${times} times`);
    expect(said.includes("“Parcel check” didn’t finish."), "it doesn't say which cron");
    page.close();
  });
}

async function navigationChecks({ gateway, token, seeded }) {
  await check("mouse back and forward stay in the app and move one chat at a time", async () => {
    // A real page behind the app catches a Back that Chromium handles as well.
    const browser = await newBrowser();
    const page = await browser.open({ url: `${gateway}/health` });
    await page.until("the preceding page loads", () => location.pathname === "/health");
    await page.goto(`${gateway}/#token=${token}&thread=${seeded.long}`);
    const chat = (name) =>
      page.until(
        "the chat with " + name,
        (n) => document.querySelector(".chat-header")?.innerText === n,
        name,
      );
    await chat("Alice");
    const start = await page.run(() => performance.timeOrigin);
    for (const name of ["Bob", "Cody"]) {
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
      await chat(name);
    }
    for (const [button, name] of [
      ["back", "Bob"],
      ["back", "Alice"],
      ["back", "Alice"],
      ["forward", "Bob"],
      ["forward", "Cody"],
    ]) {
      const mouse = { x: 100, y: 180, button, clickCount: 1 };
      await page.send("Input.dispatchMouseEvent", {
        ...mouse,
        type: "mousePressed",
        buttons: button === "back" ? 8 : 16,
      });
      await page.send("Input.dispatchMouseEvent", { ...mouse, type: "mouseReleased" });
      await chat(name);
    }
    expect((await page.run(() => performance.timeOrigin)) === start, "reloaded the app");
    expect(!page.errors.length, page.errors.join("\n"));
    page.close();
  });
}

/** The search finds messages, and opens the chat at the one you pick, however far back it is. */
async function searchChecks(app) {
  const page = await openChat(await newBrowser(), app, app.seeded.short, { theme: "dark" });
  await check("a message can be found and opened, far back in its chat", async () => {
    await page.key("KeyK", "k", 75, { mod: true });
    await page.until("the search opens", () =>
      Boolean(document.querySelector("[role=combobox]") === document.activeElement),
    );
    await page.send("Input.insertText", { text: "needle haystack" });
    const found = await page.until("the message is found", () => {
      const rows = [...document.querySelectorAll('[aria-label="Messages"] [role=option]')];
      return rows.length ? rows.map((row) => row.innerText) : null;
    });
    expect(found.length === 1, `found ${found.length}: ${found.join(" | ")}`);
    expect(found[0].includes("You: The needle"), `it says ${found[0]}`);
    const marked = await page.run(() =>
      [...document.querySelectorAll('[aria-label="Messages"] b')].map((b) => b.innerText).join(),
    );
    expect(marked === "needle,haystack", `marked: ${marked}`);
    await page.screenshot(path.join(out, "search.png"));
    await page.key("Enter", "Enter", 13);
    const place = await page.until("its chat opens at it", () => {
      const message = document.querySelector('[data-item="needle"]')?.getBoundingClientRect();
      const last = document.body.innerText.includes("Reply 400");
      const ringed = document.querySelector('[data-item="needle"]')?.getAnimations().length > 0;
      return message && message.top > 60 && message.bottom < innerHeight - 60
        ? { last, ringed }
        : null;
    });
    // And stays there: nothing pulls the chat back to its end.
    await sleep(300);
    const still = await page.run(() => {
      const { top, bottom } = document
        .querySelector('[data-item="needle"]')
        .getBoundingClientRect();
      return top > 60 && bottom < innerHeight - 60;
    });
    expect(place.last && still, "the chat moved away from it");
    expect(place.ringed, "nothing shows which message it is");
    await page.screenshot(path.join(out, "search-opened.png"));
  });
  page.close();
}

/** Reactions, replies and quotes: made here, kept by the gateway, there after a reload. */
async function talkChecks(app) {
  const browser = await newBrowser();
  const page = await openChat(browser, app, app.seeded.talk, { theme: "dark" });
  const press = (label) =>
    page.until(
      `"${label}" is there`,
      (l) => {
        const button = document.querySelector(`button[aria-label="${l}"]`);
        button?.click();
        return Boolean(button);
      },
      label,
    );
  const chips = () =>
    page.run(() =>
      [...document.querySelectorAll('[aria-label*=" by "]')].map((c) =>
        c.getAttribute("aria-label"),
      ),
    );
  const waitFor = (what, wanted) =>
    page.until(
      what,
      (list) =>
        JSON.stringify(
          [...document.querySelectorAll('[aria-label*=" by "]')].map((c) => c.ariaLabel),
        ) === list,
      JSON.stringify(wanted),
    );
  const BOTS = "🎉 by Cody";

  await check("you and the bot can react to each other's messages", async () => {
    await page.until("the reply shows", () => document.querySelector("[data-cite-item]") !== null);
    const first = await chips();
    expect(
      first.length === 1 && first[0] === BOTS,
      `at first there's ${first.join(", ") || "none"}`,
    );
    await press("React");
    await press("👍");
    await waitFor("your 👍 shows", [BOTS, "👍 by You. Take it back"]);
    await press("React");
    await press("❤️");
    await waitFor("❤️ replaces it", [BOTS, "❤️ by You. Take it back"]);
    await page.screenshot(path.join(out, "reactions.png"));
    await press("❤️ by You. Take it back");
    await waitFor("it's gone", [BOTS]);
    await press("React");
    await press("👀");
    await waitFor("your 👀 shows", [BOTS, "👀 by You. Take it back"]);
    // Kept by the gateway: another window has it too.
    const other = await openChat(browser, app, app.seeded.talk, {});
    await other.until(
      "the reaction is there in another window",
      () => document.querySelector('[aria-label^="👀 by You"]') !== null,
    );
    other.close();
  });

  await check("a reaction can be picked with the keyboard", async () => {
    await page.run(() =>
      document.querySelector("[data-cite-item]").closest("[tabindex='0']").focus(),
    );
    await page.key("KeyE", "e", 69);
    await page.until("an emoji has the keyboard", () => document.activeElement.ariaLabel === "👀");
    await page.key("Escape", "Escape", 27);
    await page.until(
      "it closes, and the message has the keyboard again",
      () =>
        !document.querySelector("[role=menuitemradio]") &&
        document.activeElement.querySelector("[data-cite-item]") !== null,
    );
  });

  await check("a reaction reaches the bot by itself, and it acts on it", async () => {
    await page.send("Page.bringToFront");
    const replies = () =>
      page.run(() =>
        [...document.querySelectorAll("[data-cite-item]")].map((el) => el.innerText.trim()),
      );
    // It has heard of the 👀 by now, and had nothing to say.
    await sleep(2500);
    const quiet = await replies();
    expect(quiet.length === 1, `after 👀 the bot's messages are: ${quiet.join(" / ")}`);
    await press("React");
    await press("👍");
    await page.until("the bot does what it offered", () =>
      document.body.innerText.includes("Done, the second lamp is on its way."),
    );
    const now = await replies();
    expect(
      now.length === 2 && now[0].startsWith("Good to hear."),
      `the bot's messages are now: ${now.join(" / ")}`,
    );
    const text = await page.run(() => document.body.innerText);
    expect(text.includes("Show activity (1 step)"), "the work it did isn't shown");
    expect(!text.includes("NO_REPLY"), "it says NO_REPLY in the chat");
    await page.screenshot(path.join(out, "reaction-turn.png"));
  });

  await check("you can reply to a message, or to a part you highlight", async () => {
    await page.send("Page.bringToFront");
    await press("Reply");
    await page.until("it says what you're replying to", () =>
      document.body.innerText.includes("Replying to Good to hear. The batteries come Thursday."),
    );
    const typing = await page.run(() => document.activeElement.tagName);
    expect(typing === "TEXTAREA", `the keyboard is on ${typing}, not the message box`);
    // Highlight "batteries" as a mouse would leave it.
    await page.run(() => {
      const word = document.querySelector("[data-cite-item] strong");
      getSelection().selectAllChildren(word);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    await page.until("Cite is offered", () => {
      const cite = [...document.querySelectorAll("button")].find((b) => b.textContent === "Cite");
      cite?.click();
      return Boolean(cite);
    });
    await page.until(
      "the quote waits above the message box",
      () => document.querySelector('[aria-label="Comment on selected text"]') !== null,
    );
    await page.screenshot(path.join(out, "reply.png"));
    // Sent: the quote goes along, and the bot answers.
    await page.run(() => document.querySelector("textarea").focus());
    await page.send("Input.insertText", { text: "Red ones please" });
    await page.key("Enter", "Enter", 13);
    await page.until("the bot answers it", () =>
      document.body.innerText.includes("You said: Red ones please"),
    );
    expect(!page.errors.length, page.errors.join("\n"));
  });
  page.close();
}

/** What a bot at work looks like: a witty line with a light passing over it, and a new one in time. */
async function workingChecks(app) {
  const page = await openChat(await newBrowser(), app, app.seeded.watch, { motion: true });
  /** The line's words, and what a screen reader hears. */
  const line = (work) =>
    page.until(
      `it says it's ${work}`,
      (plain) => {
        const words = document.querySelector(".shimmer");
        const heard = words?.closest("[aria-live]").querySelector(".sr-only").textContent;
        return heard === plain ? words.textContent : null;
      },
      `${PLAIN[work]}…`,
    );
  const witty = (work, text) =>
    expect(WITTY[work].includes(text.replace(/…$/, "")), `"${text}" isn't a line for ${work}`);

  await check("a bot at work says so in its own way, and it shimmers", async () => {
    await page.run(() => document.querySelector("textarea").focus());
    await page.send("Input.insertText", { text: "Take your time" });
    await page.key("Enter", "Enter", 13);
    const first = await line("thinking");
    witty("thinking", first);
    // It waits a second before it shows. Both at once: the next line may be here by then.
    await page.until("the sidebar says the same", () => {
      const says = document.querySelector(".shimmer")?.textContent;
      return says && document.querySelector("nav").innerText.includes(says);
    });
    // It fades in after a second, and the chat scrolls to it: what's measured next has to be all
    // there and hold still.
    let place = "";
    for (let still = 0, i = 0; still < 3 && i < 80; i++) {
      await sleep(100);
      const now = await page.run(() => {
        const words = document.querySelector(".shimmer");
        for (let el = words; el; el = el.parentElement)
          if (getComputedStyle(el).opacity !== "1") return "";
        const { left, top, width } = words?.getBoundingClientRect() ?? {};
        return [words?.textContent, left, top, width].join(" ");
      });
      still = now && now === place ? still + 1 : 0;
      place = now;
    }
    await page.screenshot(path.join(out, "working.png"));

    // Stop the light in the middle: the words there are bright, and those at the edges dim. The words
    // change every few seconds, with a light of their own: then what was seen is of neither.
    const measure = async () => {
      const { left, width, top, height } = await page.run(() => {
        const words = document.querySelector(".shimmer");
        const [light] = words.getAnimations();
        if (light?.playState !== "running") return {};
        light.pause();
        light.currentTime = light.effect.getComputedTiming().duration / 2;
        return words.getBoundingClientRect().toJSON();
      });
      expect(width, "the light doesn't move");
      const points = [];
      for (let x = Math.ceil(left); x < left + width; x++)
        for (let y = top + 4; y < top + height - 4; y++) points.push([x, y]);
      const seen = await page.pixels(points);
      const held = await page.run(() => {
        const [light] = document.querySelector(".shimmer")?.getAnimations() ?? [];
        if (light?.playState !== "paused") return false;
        light.play();
        return true;
      });
      const brightest = (from, to) =>
        Math.max(
          ...seen.flatMap(([r], i) => {
            const at = (points[i][0] - left) / width;
            return at >= from && at < to ? [r] : [];
          }),
        );
      return held && [brightest(0, 0.12), brightest(0.4, 0.6), brightest(0.88, 1)];
    };
    const [start, middle, end] = (await measure()) || (await measure()) || [];
    expect(
      middle > start + 60 && middle > end + 60 && Math.min(start, end) > 80,
      `from left to right the words are ${start}, ${middle}, ${end} bright`,
    );

    const second = await page.until(
      `another line within ${PHRASE_MS} ms`,
      (was) => {
        const now = document.querySelector(".shimmer")?.textContent;
        return now && now !== was ? now : null;
      },
      first,
    );
    witty("thinking", second);
    witty("command", await line("command"));
    await page.until("the answer replaces it", () =>
      document.body.innerText.includes("That was worth the wait."),
    );
    await page.until("the line is gone", () => document.querySelector(".shimmer") === null);
    expect(!page.errors.length, page.errors.join("\n"));
  });
  page.close();
}

/** A bot that names another: its picture and name in its color, and a click away. */
async function nameChecks(app) {
  const browser = await newBrowser();
  for (const theme of ["dark", "light"])
    await check(`${theme}: a bot's name in a message is a link to it, in its color`, async () => {
      const page = await openChat(browser, app, app.seeded.names, { theme });
      const names = await page.until("the names show", () => {
        const found = [...document.querySelectorAll("[data-cite-item] .mention")];
        return found.length
          ? found.map((el) => ({
              name: el.textContent,
              color: getComputedStyle(el).color,
              picture: el.querySelector("svg") !== null,
              bold: el.closest("strong") !== null,
            }))
          : null;
      });
      // Not "Bob jokes", `Bob`, "typist", itself, or the name in the link.
      expect(
        names.map((n) => n.name).join() === "Cody,Bob,Typist,Bob",
        `it links ${names.map((n) => n.name).join(", ")}`,
      );
      const [orange, red, blue] =
        theme === "dark"
          ? ["rgb(234, 141, 66)", "rgb(237, 93, 93)", "rgb(97, 147, 237)"]
          : ["rgb(164, 83, 18)", "rgb(210, 23, 23)", "rgb(25, 98, 227)"];
      const colors = names.map((n) => n.color).join(" ");
      expect(colors === [orange, red, blue, red].join(" "), `they're ${colors}`);
      expect(
        names.every((n) => n.picture),
        "one has no picture",
      );
      await page.screenshot(path.join(out, `names-${theme}.png`));
      await page.run(() => document.querySelector("[data-cite-item] .mention").click());
      await page.until("a click opens that bot's chat", () =>
        document.querySelector(".chat-header")?.innerText.includes("Cody"),
      );
      expect(!page.errors.length, page.errors.join("\n"));
      page.close();
    });
}

async function fileChecks(app) {
  const browser = await newBrowser();
  await check("a file you paste goes along, and is in the library at once", async () => {
    const page = await openChat(browser, app, app.seeded.watch, { theme: "dark", width: 1400 });
    const press = (name) =>
      page.until(
        `"${name}" is there`,
        (n) => {
          const button = [...document.querySelectorAll("button")].find(
            (b) => (b.ariaLabel ?? b.textContent) === n && b.getClientRects().length,
          );
          button?.click();
          return Boolean(button);
        },
        name,
      );
    const library = () => document.querySelector("section[aria-label=Library]")?.innerText ?? "";
    if (await page.run(() => !document.querySelector("aside[aria-label$=details]")))
      await press("Show details");
    await press("Library");
    await page.until("the library is empty", () =>
      document
        .querySelector("section[aria-label=Library]")
        ?.innerText.includes("Files you send Cody show up here."),
    );
    await page.run(() => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File(["%PDF-1.4"], "plan.pdf", { type: "application/pdf" }));
      const box = document.querySelector("textarea[data-composer]");
      box.focus();
      box.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
    });
    await page.until("it's waiting to be sent", () =>
      document
        .querySelector("ul[aria-label='Attachments to send']")
        ?.innerText.includes("plan.pdf"),
    );
    await page.key("Enter", "Enter", 13);
    await page.until("the library has it", () =>
      document.querySelector("section[aria-label=Library]")?.innerText.includes("plan.pdf"),
    );
    // A link would show the token to whatever opens it.
    const links = await page.run(
      () => document.querySelectorAll("section[aria-label=Library] a").length,
    );
    expect(!links, `the library has ${links} links: ${await page.run(library)}`);
    expect(!page.errors.length, page.errors.join("\n"));
    page.close();
  });
}

/** Writes in the message box and presses Enter. */
async function say(page, text) {
  await page.run(() => document.querySelector("textarea").focus());
  await page.send("Input.insertText", { text });
  await page.key("Enter", "Enter", 13);
}
/** How many of your messages say this. */
function sentTimes(page, text) {
  return page.run(
    (words) =>
      [...document.querySelectorAll(".bg-bubble-user")].filter((b) => b.innerText.trim() === words)
        .length,
    text,
  );
}
function until(page, text) {
  return page.until(`"${text}" is there`, (words) => document.body.innerText.includes(words), text);
}

/** The connection goes just as a message does: it may have arrived, and the app can't know. */
async function sendChecks(app) {
  const page = await openChat(await newBrowser(), app, app.seeded.drops, { theme: "dark" });
  await until(page, "Hello!");
  const dropOnSend = (arrives) =>
    page.run((through) => {
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (!String(data).includes("threads.send")) return send.call(this, data);
        WebSocket.prototype.send = send;
        if (through) send.call(this, data);
        this.close();
      };
    }, arrives);
  const boxIs = (what, text) =>
    page.until(what, (words) => document.querySelector("textarea").value === words, text);
  await check(
    "a message that arrived as the connection dropped isn't left to send again",
    async () => {
      await dropOnSend(true);
      await say(page, "Order one lamp");
      await until(page, "You said: Order one lamp");
      await boxIs("the message box empties by itself", "");
      const times = await sentTimes(page, "Order one lamp");
      expect(times === 1, `it's in the chat ${times} times`);
    },
  );
  await check("one that didn't arrive waits in the box, and sending it again works", async () => {
    await dropOnSend(false);
    await say(page, "Order one chair");
    await until(page, "The connection dropped");
    await page.until(
      "it's connected again",
      () => !document.body.innerText.includes("Reconnecting"),
    );
    await sleep(1500);
    await boxIs("the message is still in the box", "Order one chair");
    await page.key("Enter", "Enter", 13);
    await until(page, "You said: Order one chair");
    await boxIs("the message box is empty", "");
    const times = await sentTimes(page, "Order one chair");
    expect(times === 1, `it's in the chat ${times} times`);
  });
  page.close();
}

/** "Always allow" is for the command on the card, not for whatever else comes along with it. */
async function ruleChecks(app) {
  const page = await openChat(await newBrowser(), app, app.seeded.rules, { theme: "light" });
  await until(page, "Hello!");
  const press = (label) =>
    page.until(
      `"${label}" is there`,
      (l) => {
        const button = [...document.querySelectorAll("button")].find(
          (b) => b.innerText.trim() === l,
        );
        button?.click();
        return Boolean(button);
      },
      label,
    );
  await check("Always allow covers that command, not one chained to it", async () => {
    await say(page, "Run: git status");
    await until(page, "Always allow covers git status");
    await page.screenshot(path.join(out, "always-allow.png"));
    await press("Always allow");
    await until(page, "Ran git status");
    await say(page, "Run: git status; rm -rf notes");
    await until(page, "Always allow covers rm -rf notes");
    await press("Deny");
    await until(page, "Didn't run git status; rm -rf notes");
    // The rule itself still works: no card this time.
    await say(page, "Run: cd /tmp && git status");
    await until(page, "Ran cd /tmp && git status");
    expect(!page.errors.length, page.errors.join("\n"));
  });
  page.close();
}

async function deviceChecks(app) {
  const browser = await newBrowser();
  const post = (what, body) =>
    fetch(`${app.gateway}/api/pair/${what}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${app.token}` },
      body: JSON.stringify(body),
    }).then((r) => r.json());
  await check("a device that's removed is cut off while it's connected", async () => {
    const { requestId, secret, code } = await post("request", { name: "Lost phone" });
    await post("approve", { code });
    const status = `${app.gateway}/api/pair/status?requestId=${requestId}&secret=${secret}`;
    const { token } = await fetch(status).then((r) => r.json());
    const socket = new WebSocket(`${app.gateway.replace("http", "ws")}/ws?token=${token}`);
    const event = (name) => new Promise((done) => socket.addEventListener(name, () => done(name)));
    const closed = event("close");
    const opened = await Promise.race([event("open"), closed]);
    expect(opened === "open", "the paired device can't connect");

    const page = await openChat(browser, app, app.seeded.short, { theme: "dark" });
    for (const name of ["Settings", "Devices", "Revoke", "Revoke access"])
      await page.until(
        `"${name}" is there`,
        (n) => {
          const button = [...document.querySelectorAll("button")].find(
            (b) => (b.ariaLabel ?? b.textContent.trim()) === n && b.getClientRects().length,
          );
          button?.click();
          return Boolean(button);
        },
        name,
      );
    const late = new Promise((done) => setTimeout(() => done("still open"), 5000));
    const end = await Promise.race([closed, late]);
    expect(end === "close", "its connection is still open");
    page.close();
  });
  await check("a bot can be muted from its menu, and says so in the list", async () => {
    const page = await openChat(browser, app, app.seeded.short, { theme: "dark" });
    const menu = (item) =>
      page.until(
        `Alice's menu has "${item}"`,
        (wanted) => {
          const found = [...document.querySelectorAll("[role=menuitem]")].find(
            (i) => i.textContent.trim() === wanted,
          );
          if (found) found.click();
          else
            [...document.querySelectorAll("button[data-drag-handle]")]
              .find((row) => row.textContent.startsWith("Alice"))
              ?.dispatchEvent(
                new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 40 }),
              );
          return Boolean(found);
        },
        item,
      );
    const muted = (is) =>
      page.until(
        is ? "Alice is shown as muted" : "Alice is no longer muted",
        (wanted) => Boolean(document.querySelector("[aria-label=Muted]")) === wanted,
        is,
      );
    await menu("Mute");
    await muted(true);
    await page.screenshot(path.join(out, "muted.png"));
    await menu("Unmute");
    await muted(false);
    page.close();
  });
  // After the first one: that revokes the only device there is.
  await check("a new device is let in from the notice, by its code", async () => {
    const page = await openChat(browser, app, app.seeded.short, { theme: "light" });
    const { requestId, secret, code } = await post("request", { name: "New phone" });
    await page.until(
      "the notice shows the device and its code",
      (shown) => {
        const notice = [...document.querySelectorAll("[role=status]")].map((n) => n.innerText);
        return notice.some((n) => n.includes("New phone wants to connect") && n.includes(shown));
      },
      `${code.slice(0, 3)}-${code.slice(3)}`,
    );
    await page.screenshot(path.join(out, "connect.png"));
    await page.until("Approve can be clicked", () => {
      const button = [...document.querySelectorAll("[role=status] button")].find(
        (b) => b.textContent === "Approve" && !b.disabled,
      );
      button?.click();
      return Boolean(button);
    });
    await page.until(
      "the notice goes",
      () => !document.body.innerText.includes("New phone wants to connect"),
    );
    const status = `${app.gateway}/api/pair/status?requestId=${requestId}&secret=${secret}`;
    const { token } = await fetch(status).then((r) => r.json());
    expect(token, "the device wasn't let in");
    page.close();
  });
}

/** This gateway as the Nightly release, with an older Stable beside it (src/releases/layout.ts). */
function followTrack(dataDir) {
  const releases = path.join(dataDir, "releases");
  const stable = path.join(releases, "0.3.1");
  fs.mkdirSync(path.join(stable, "apps/gateway/src/releases"), { recursive: true });
  for (const file of [".release-ready", "apps/gateway/src/releases/trial.ts"])
    fs.writeFileSync(path.join(stable, file), "");
  // Checked as an older app (olderApps.mjs), the gateway is another checkout's.
  const gateway = process.env.OPEN_BOT_TRY_GATEWAY;
  const code = gateway ? path.resolve(path.dirname(gateway), "../../..") : root;
  fs.symlinkSync(code, path.join(releases, "0.3.2"));
  for (const [name, to] of Object.entries({ stable: "0.3.1", nightly: "0.3.2", current: "0.3.2" }))
    fs.symlinkSync(to, path.join(releases, name));
  fs.writeFileSync(path.join(releases, "track.json"), '{"track":"nightly"}');
  const win = path.join(dataDir, "downloads/desktop/win");
  fs.mkdirSync(win, { recursive: true });
  for (const version of ["0.3.1", "999.0.0"])
    fs.writeFileSync(path.join(win, `Open-Bot-Setup-${version}.yml`), `version: ${version}\n`);
}

async function updateChecks(app) {
  await check("apps are only offered builds that go with this gateway", async () => {
    for (const address of ["win", "nightly/win"]) {
      const feed = await fetch(`${app.gateway}/downloads/desktop/${address}/latest.yml`);
      expect((await feed.text()) === "version: 0.3.1\n", `${address} offers something else`);
    }
    const mac = await fetch(`${app.gateway}/downloads/desktop/mac/latest-mac.yml`);
    expect(mac.status === 404, `with no Mac build it answers ${mac.status}`);
  });
  await check("an app that's too old is told so, and how to get out of it", async () => {
    const answer = (v) => fetch(`${app.gateway}/api/auth?token=${app.token}&v=${v}`);
    const [older, same] = await Promise.all([answer(0), answer(1)]);
    expect(older.status === 426 && same.status === 200, `${older.status} and ${same.status}`);
    // As an app this gateway has left behind: it can't connect, and the gateway says why.
    const browser = await newBrowser();
    const page = await browser.open({
      url: app.gateway,
      init: `${app.init}
        const real = window.fetch;
        window.fetch = (url, ...rest) => String(url).includes("/api/auth")
          ? Promise.resolve(new Response('{"protocolVersion":99}', { status: 426 }))
          : real(url, ...rest);
        window.WebSocket = class extends window.WebSocket {
          constructor(url) { super(String(url).replace(/v=\\d+/, "v=0")); }
        };`,
    });
    await page.until(
      "it says so, with a button",
      () =>
        document.body?.innerText.includes("too old for your gateway") &&
        [...document.querySelectorAll("button")].some((b) => b.innerText === "Reload Open Bot"),
    );
    await page.screenshot(path.join(out, "too-old.png"));
    page.close();
  });
  /** Presses the button or option that starts with `name`, once it can be. */
  const presser = (page) => (name) =>
    page.until(
      `"${name}" is there`,
      (n) => {
        const found = [...document.querySelectorAll("button, [role=option]")].find(
          (b) =>
            (b.ariaLabel ?? b.innerText).trim().startsWith(n) &&
            b.getClientRects().length &&
            !b.disabled,
        );
        found?.click();
        return Boolean(found);
      },
      name,
    );
  await check(
    "Settings → Usage shows Claude's limits, of each account behind a proxy",
    async () => {
      const page = await openChat(await newBrowser(), app, app.seeded.short, { theme: "dark" });
      const press = presser(page);
      await press("Settings");
      await press("Usage");
      // Asking the other agents takes a moment.
      let shown = "";
      for (let i = 0; i < 100 && !shown; i++) {
        await sleep(300);
        shown = await page.run(() =>
          [...document.querySelectorAll("section[aria-label=Claude] [role=meter]")]
            .map((m) => `${m.ariaLabel} ${m.ariaValueNow}`)
            .join(", "),
        );
      }
      await page.screenshot(path.join(out, "usage.png"));
      const wanted =
        "Work · 5-hour limit 26, Work · Weekly limit 65, Home · 5-hour limit 93, Home · Weekly limit 65";
      expect(shown === wanted, `it shows: ${shown || "nothing"}`);
      page.close();
    },
  );
  await check("Settings → About moves the gateway to another track", async () => {
    const page = await openChat(await newBrowser(), app, app.seeded.short, { theme: "dark" });
    const press = presser(page);
    const says = (text) =>
      page.until(`it says "${text}"`, (t) => document.body.innerText.includes(t), text);
    const releases = path.join(app.dataDir, "releases");
    const state = (value) =>
      fs.writeFileSync(path.join(releases, "state.json"), JSON.stringify(value));
    await press("Settings");
    await press("About");
    await says("Stable is 0.3.1, Nightly is 0.3.2.");
    await page.screenshot(path.join(out, "track.png"));
    await press("Update track");
    await page.until("both tracks say what they are", () =>
      ["tried out on Nightly first", "once a day"].every((words) =>
        document.body.innerText.includes(words),
      ),
    );
    await page.screenshot(path.join(out, "track-menu.png"));
    const cut = await page.run(() =>
      [...document.querySelectorAll("[role=option] .truncate")]
        .filter((label) => label.scrollWidth > label.clientWidth)
        .map((label) => label.textContent),
    );
    expect(!cut.length, `cut off: ${cut.join(", ")}`);
    await press("Stable");
    await says("Moving to 0.3.1…");
    const { track } = JSON.parse(fs.readFileSync(path.join(releases, "track.json"), "utf8"));
    expect(track === "stable", `the pick was saved as ${track}`);
    state({ track: "nightly", moving: { to: "0.3.1", waitingFor: ["Scout"] } });
    await says("Moving to 0.3.1 once Scout is done.");
    // What cli.ts does when it doesn't work: the pick is undone, with why.
    fs.writeFileSync(path.join(releases, "track.json"), '{"track":"nightly"}');
    state({ track: "nightly", moving: null, problem: "Couldn't move to 0.3.1.", failed: "0.3.1" });
    await says("Couldn't move to 0.3.1.");
    await page.screenshot(path.join(out, "track-problem.png"));
    expect(!page.errors.length, page.errors.join("\n"));
    page.close();
  });
}

async function cardChecks(app) {
  const browser = await newBrowser();
  for (const [name, options] of [
    ["wide", { theme: "dark", height: 1500 }],
    ["on a narrow screen", { theme: "light", width: 390, height: 1700 }],
  ])
    await check(`cards show, ${name}`, async () => {
      const page = await openChat(browser, app, app.seeded.cards, options);
      const cards = await page.until("four cards", () => {
        const found = [...document.querySelectorAll("article")];
        return found.length === 4
          ? found.map((card) => {
              const { left, right } = card.getBoundingClientRect();
              const spill = [...card.querySelectorAll("*")].some((el) => {
                const r = el.getBoundingClientRect();
                return r.right > right + 0.5 || r.left < left - 0.5;
              });
              const step = card.querySelector("[role=progressbar]")?.getAttribute("aria-valuetext");
              const links = [...card.querySelectorAll("a")].map((a) => a.rel);
              return { title: card.querySelector("h3").textContent, right, spill, step, links };
            })
          : null;
      });
      expect(cards[0].title.startsWith("Delivered"), `the first is "${cards[0].title}"`);
      expect(cards[0].step === "Delivered", `it's at "${cards[0].step}"`);
      expect(cards[2].step === "Test (stuck)", `the third is at "${cards[2].step}"`);
      for (const card of cards) {
        expect(!card.spill, `something sticks out of "${card.title}"`);
        expect(card.right <= (options.width ?? 1200), `"${card.title}" runs off the screen`);
        expect(
          card.links.every((rel) => rel.includes("noopener")),
          "a link can reach back",
        );
      }
      const text = await page.run(() => document.body.innerText);
      expect(!text.includes("Show activity"), "a card is also listed as a step");
      expect(text.includes("One is here"), "the reply after the cards is missing");
      const broken = await page.run(() =>
        [...document.querySelectorAll(".md :is(th, td)")].flatMap((cell) => {
          const node = cell.firstChild;
          return [...node.data.matchAll(/\S+/g)].flatMap(({ 0: word, index }) => {
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + word.length);
            return new Set([...range.getClientRects()].map((r) => r.top)).size > 1 ? [word] : [];
          });
        }),
      );
      expect(!broken.length, `the table breaks words in two: ${broken.join(", ")}`);
      await page.screenshot(path.join(out, `cards-${options.theme}.png`));
      // A site without an icon answers 404, which Chromium reports; anything else is a fault.
      const errors = page.errors.filter((e) => !/404/.test(e));
      expect(!errors.length, errors.join("\n"));
      page.close();
    });
}

async function verifyLive() {
  const gateway = process.env.OPEN_BOT_URL ?? "http://127.0.0.1:4773";
  const home = process.env.OPEN_BOT_HOME ?? path.join(os.homedir(), ".open-bot");
  const token = fs.readFileSync(path.join(home, "token"), "utf8").trim();
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  await check("the gateway is up", () => up(gateway));
  await check("it serves this checkout's web build", async () => {
    const asset = (html) => /assets\/index-[\w-]+\.js/.exec(html)?.[0];
    const served = asset(await (await fetch(gateway)).text());
    const built = asset(fs.readFileSync(path.join(root, "apps/web/dist/index.html"), "utf8"));
    expect(served && served === built, `it serves ${served}, the build is ${built}`);
  });
  const browser = await newBrowser();
  const page = await browser.open({ url: gateway, init: connected(gateway, token) });
  await check("the app loads with your bots", () =>
    page.until("the bots show", () => document.querySelectorAll("nav .blob").length > 0),
  );
  await check("the gateway runs this commit", async () => {
    await page.run(() => document.querySelector("[aria-label=Settings]").click());
    const commit = await page.until("Settings → About shows the gateway", () => {
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent.trim() === "About")
        ?.click();
      return /Gateway [\d.]+\s*Build (\w+)/.exec(document.body.innerText)?.[1];
    });
    // Only what the gateway runs matters: a later commit elsewhere doesn't need a restart.
    const changed = git(
      "diff",
      "--name-only",
      commit,
      "HEAD",
      "--",
      "apps/gateway/src",
      "packages/contracts/src",
    );
    expect(!changed, `it runs ${commit}; since then: ${changed.split("\n").join(", ")}`);
  });
  await check("no errors in the console", () =>
    expect(!page.errors.length, page.errors.join("\n")),
  );
  page.close();
}

async function up(gateway) {
  for (let i = 0; i < 150; i++) {
    try {
      if ((await (await fetch(`${gateway}/health`)).json()).ok) return;
    } catch {
      // starting
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`No answer from ${gateway}/health`);
}

function freePort() {
  return new Promise((done) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}
