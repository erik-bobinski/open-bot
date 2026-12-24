/**
 * Every key and character there is, typed on real bot desktops and read back from the apps there:
 * a browser and a terminal. A key that arrives as another one looks fine everywhere but in the app
 * it's typed into, so nothing less than this catches it (see desktops/virtualKeyboard.ts).
 *
 *   node apps/gateway/verify/keyboard.ts     part of `pnpm run verify`
 *
 * Exits 1 when a character goes missing (with a picture of that desktop in verify-output/), 2 when this machine can't run bot desktops.
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { InputAction } from "@open-bot/contracts";
import { EVDEV, NUMPAD_KEYS, OTHER_KEYS, PRINTING_KEYS } from "@open-bot/contracts/keyboard";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import type { WindowInfo } from "../src/computer.ts";
import { GatewayConfig } from "../src/config.ts";
import {
  CLOSE_TIMEOUT_MS,
  Desktops,
  layer as desktopsLayer,
  OUTPUT,
} from "../src/desktops/desktops.ts";
import { launchCommand } from "../src/launchApps.ts";
import { layer as storeLayer } from "../src/store.ts";
import { which } from "../src/providers/process.ts";
import { keyPages } from "./keyPage.mjs";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");
const { ShiftLeft, ControlLeft } = OTHER_KEYS;

const OUT = NodePath.resolve(import.meta.dirname, "../../../verify-output");
const dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-keyboard-"));
const pages = await keyPages();
const config = Layer.succeed(GatewayConfig, {
  host: "127.0.0.1",
  port: 0,
  dataDir,
  dbPath: NodePath.join(dataDir, "gateway.sqlite"),
  token: Redacted.make("keyboard"),
  webDistDir: null,
  defaultCwd: dataDir,
  allowedOrigins: [],
});

const failures: string[] = [];
const report = (name: string, problems: ReadonlyArray<string>) => {
  if (problems.length) failures.push(name);
  console.log(`${problems.length ? "FAIL" : "ok"}  ${name}`);
  for (const problem of problems.slice(0, 12)) console.log(`      ${problem}`);
  if (problems.length > 12) console.log(`      and ${problems.length - 12} more`);
};

type Send = (...actions: InputAction[]) => Promise<void>;
type Page = ReturnType<typeof pages.page>;

const down = (code: number): InputAction => ({ _tag: "KeyCode", code, down: true });
const up = (code: number): InputAction => ({ _tag: "KeyCode", code, down: false });
const tap = (code: number) => [down(code), up(code)];
const type = (text: string): InputAction => ({ _tag: "Type", text });
const press = (combo: string): InputAction => ({ _tag: "Key", combo });

/** Take control: each physical key, plain and with Shift, says which key it is and what it types. */
async function everyKey(send: Send, page: Page) {
  const wanted: Array<{ key: string; code: string }> = [];
  for (const [dom, evdev, plain, shifted] of PRINTING_KEYS) {
    wanted.push({ key: plain, code: dom });
    await send(...tap(evdev));
    wanted.push({ key: "Shift", code: "ShiftLeft" }, { key: shifted, code: dom });
    await send(down(ShiftLeft), ...tap(evdev), up(ShiftLeft));
  }
  for (const [dom, evdev, types] of NUMPAD_KEYS) {
    wanted.push({ key: types, code: dom });
    await send(...tap(evdev));
  }
  const text = wanted.map((w) => (w.key === "Shift" ? "" : w.key)).join("");
  const seen = await page.until((s) => s.value.length >= text.length);
  report(
    `each of the ${PRINTING_KEYS.length + NUMPAD_KEYS.length} typing keys is itself, with Shift too`,
    [
      ...wanted.flatMap((want, i) => {
        const got = seen?.keys[i];
        return got?.key === want.key && got.code === want.code
          ? []
          : [
              `${want.code} "${want.key}" arrived as ${got ? `${got.code} "${got.key}"` : "nothing"}`,
            ];
      }),
      ...(seen?.value === text ? [] : [`the field has ${JSON.stringify(seen?.value)}`]),
    ],
  );
}

/** What bots, pasting and the phone type. */
async function everyCharacter(send: Send, page: Page) {
  const texts = {
    "every ASCII character": ASCII,
    "an email and a web address": "someone@example.com https://example.com/a-b_c?d=1&e=2#f",
    "lines and tabs": "one.\n\ttwo.\nthree.",
    "accents, symbols and other scripts": "Café naïve — “quotes” €5 ñ 日本語 Ωμέγα",
    emoji: "🙂 ok 👍🏽, 👨‍👩‍👧 and 🇯🇵!",
    "more different characters than keys": Array.from({ length: 100 }, (_, i) =>
      String.fromCharCode(0x4e00 + i),
    ).join(""),
  };
  let before = "";
  for (const [what, text] of Object.entries(texts)) {
    await send(type(text));
    const seen = await page.until((s) => s.value.length >= before.length + text.length);
    const got = seen?.value.slice(before.length) ?? "";
    report(`text: ${what}`, got === text ? [] : [`got ${JSON.stringify(got)}`]);
    before = seen?.value ?? "";
  }
}

async function shortcuts(send: Send, page: Page) {
  const problems: string[] = [];
  const combos: Array<[combo: string, code: string, key: string, held: string]> = [
    ["ctrl+period", "Period", ".", "ctrl"],
    ["ctrl+shift+k", "KeyK", "K", "ctrl+shift"],
    ["shift+Tab", "Tab", "Tab", "shift"],
    ["alt+Left", "ArrowLeft", "ArrowLeft", "alt"],
    ["Page_Down", "PageDown", "PageDown", ""],
    ["F8", "F8", "F8", ""],
    ["Return", "Enter", "Enter", ""],
    ["BackSpace", "Backspace", "Backspace", ""],
    [".", "Period", ".", ""],
    ["?", "Slash", "?", "shift"],
  ];
  const real = (s: { keys: Array<{ key: string }> }) =>
    s.keys.filter((k) => !/^(Shift|Control|Alt)$/.test(k.key));
  for (const [i, [combo, code, key, held]] of combos.entries()) {
    await send(press(combo));
    const seen = await page.until((s) => real(s).length > i);
    const got = real(seen)[i] as { key: string; code: string; held: string } | undefined;
    if (got?.key !== key || got.code !== code || got.held !== held)
      problems.push(
        `${combo} arrived as ${got ? `${got.held} ${got.code} "${got.key}"` : "nothing"}`,
      );
  }
  report("shortcuts", problems);

  await send(press("ctrl+a"), press("Delete"), type("abc."));
  await send(
    down(ShiftLeft),
    ...tap(OTHER_KEYS.ArrowLeft),
    ...tap(OTHER_KEYS.ArrowLeft),
    up(ShiftLeft),
  );
  const selected = await page.until((s) => s.selected === "c.");
  await send(down(ControlLeft));
  await send({ _tag: "Click", display: OUTPUT, x: 900, y: 600, button: "left", double: false });
  await send(up(ControlLeft));
  const clicked = await page.until((s) => s.clicks.at(-1) === "ctrl");
  await send(down(EVDEV.KeyA!));
  const repeated = await page.until(
    (s) => s.keys.filter((k: { repeat: boolean }) => k.repeat).length > 2,
    3000,
  );
  await send({ _tag: "ReleaseAll" });
  report("keys that are held", [
    ...(selected?.selected === "c." ? [] : [`Shift and arrows selected "${selected?.selected}"`]),
    ...(clicked?.clicks.at(-1) === "ctrl" ? [] : ["a click with Ctrl held came without it"]),
    ...(repeated?.keys.some((k: { repeat: boolean }) => k.repeat)
      ? []
      : ["a held key doesn't repeat"]),
  ]);
}

const lockOf = (name: string) =>
  NodePath.join(
    dataDir,
    "desktops",
    `${name}-${process.pid}`,
    "home/.config/chromium/SingletonLock",
  );
const lockedBy = (name: string): number | null => {
  try {
    return Number(NodeFS.readlinkSync(lockOf(name)).split("-").at(-1));
  } catch {
    return null; // not up yet, or another browser
  }
};

/** A browser stands still for a while, as on a slow machine. */
function holdUp(name: string, ms: number) {
  const pid = lockedBy(name);
  if (pid === null) return;
  process.kill(pid, "SIGSTOP");
  setTimeout(() => process.kill(pid, "SIGCONT"), ms);
}

let closingSince = 0;
const problem = await Effect.runPromise(
  Effect.gen(function* () {
    const desktops = yield* Desktops;
    const browser = launchCommand("browser", "desktop");
    if (!desktops.availability.ok) return desktops.availability.detail;
    if (!browser) return "Needs a browser.";

    /** One part of the check, on a desktop of its own, so all of them can run at once. */
    const on = (
      name: string,
      open: string,
      run: (send: Send, windows: () => Promise<ReadonlyArray<WindowInfo>>) => Promise<void>,
    ) =>
      Effect.gen(function* () {
        // The process in its name: two of these at once would share a session bus.
        const computer = yield* desktops.computerFor(`${name}-${process.pid}`);
        yield* computer.launch(open);
        const before = failures.length;
        yield* Effect.tryPromise({
          try: () =>
            run(
              async (...actions) => {
                for (const action of actions) await Effect.runPromise(computer.input(action));
              },
              () => Effect.runPromise(computer.windows),
            ),
          catch: (error) => error as Error,
        });
        if (failures.length === before) return;
        // What was on that desktop when it went wrong.
        const shot = { display: OUTPUT, intervalMs: 1000, scale: 0.6, quality: 80 };
        const { data, mime } = yield* computer.capture(shot);
        NodeFS.mkdirSync(OUT, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(OUT, `keyboard-${name}.${mime.split("/")[1]}`),
          Buffer.from(data, "base64"),
        );
      }).pipe(Effect.catch((error) => Effect.sync(() => report(name, [error.message]))));
    const inBrowser = (name: string, run: (send: Send, page: Page) => Promise<void>) => {
      const page = pages.page(name);
      return on(name, `${browser} http://${page.address}`, async (send, windows) => {
        // The first browser on a machine that has just started takes its time.
        if (!(await page.until(() => true, 60_000))) return report(name, ["the page never opened"]);
        // Its script runs before its window is up, and a click beside it can open the desktop's menu,
        // which then has the pointer.
        for (let i = 0; i < 100 && !(await windows()).some((w) => w.title.startsWith("Keys")); i++)
          await sleep(100);
        for (let i = 0; i < 30 && !page.seen()?.clicks.length; i++) {
          await send({
            _tag: "Click",
            display: OUTPUT,
            x: 900,
            y: 600,
            button: "left",
            double: false,
          });
          await page.until((s) => s.clicks.length > 0, 500);
        }
        if (!page.seen()?.clicks.length)
          return report(name, ["a click on the page never reached it"]);
        await run(send, page);
      });
    };
    const terminal = ["foot", "alacritty", "xterm"].find((name) => which(name));
    const typed = NodePath.join(dataDir, "typed");
    const inTerminal = on(
      "terminal",
      `${terminal} ${terminal === "foot" ? "" : "-e "}sh -c 'touch ${typed}.open; exec cat > ${typed}'`,
      async (send) => {
        for (let i = 0; i < 200 && !NodeFS.existsSync(`${typed}.open`); i++) await sleep(100);
        await sleep(1000);
        await send(type(`${ASCII} Café €\n`), press("ctrl+d"));
        await sleep(500);
        const got = NodeFS.readFileSync(typed, "utf8");
        report(
          "text in a terminal",
          got === `${ASCII} Café €\n` ? [] : [`got ${JSON.stringify(got)}`],
        );
      },
    );
    yield* Effect.all(
      [
        inBrowser("keys", everyKey),
        inBrowser("characters", everyCharacter),
        inBrowser("shortcuts", shortcuts),
        ...(terminal ? [inTerminal] : []),
      ],
      { concurrency: "unbounded" },
    );
    // One that's still starting when its desktop closes: its window is yet to come.
    const late = yield* desktops.computerFor(`late-${process.pid}`);
    yield* late.launch(browser);
    for (let i = 0; i < 5000 && lockedBy("late") === null; i++) yield* Effect.sleep("2 millis");
    holdUp("late", 1500);
    // And one that takes its time to close.
    holdUp("characters", 3500);
    closingSince = Date.now();
    return null;
  }).pipe(
    Effect.scoped,
    Effect.provide(desktopsLayer.pipe(Layer.provideMerge(storeLayer), Layer.provideMerge(config))),
  ),
);
const closedAfter = Date.now() - closingSince;
pages.close();
if (!problem) {
  // At the limit, something was left open and lost its screen.
  report(
    "desktops close once their apps are done",
    closedAfter < CLOSE_TIMEOUT_MS ? [] : [`they used up the ${CLOSE_TIMEOUT_MS} ms there are`],
  );
  // The desktops are gone by now. A browser that lost its screen before it could close says so, and
  // may have lost what was signed in to.
  const homes = NodePath.join(dataDir, "desktops");
  const ends = NodeFS.globSync("*/home/.config/*/Default/Preferences", { cwd: homes })
    .filter((file) => !file.startsWith("terminal")) // no browser there
    .map((file) => {
      const { profile } = JSON.parse(NodeFS.readFileSync(NodePath.join(homes, file), "utf8"));
      return `${file.split("-")[0]}: ${profile?.exit_type ?? "it never got to say"}`;
    });
  report("browsers close properly when their desktop does", [
    ...ends.filter((end) => !/: (Normal|SessionEnded)$/.test(end)),
    ...["keys", "characters", "shortcuts", "late"]
      .filter((name) => !ends.some((end) => end.startsWith(`${name}:`)))
      .map((name) => `${name}: it left nothing behind`),
  ]);
}
await sleep(500); // the desktops' browsers are closing their files
NodeFS.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
if (problem) console.log(problem);
process.exit(problem ? 2 : failures.length ? 1 : 0);
