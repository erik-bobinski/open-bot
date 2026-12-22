import * as NodeChild from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  type Display,
  GatewayError,
  type InputAction,
  type ScreenFrame,
  type ScreenRequest,
} from "@open-bot/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { comboToWtypeArgs, type ComputerShape, type WindowInfo } from "../computer.ts";
import { GatewayConfig } from "../config.ts";
import { Store } from "../store.ts";
import { run, runBuffer, which } from "../providers/process.ts";
import { availableApps, dockApp } from "../launchApps.ts";
import { chordArgs, keysymFor, MODIFIERS } from "./keys.ts";
import { setOutputMode, type Toplevels, trackToplevels } from "./desktopClient.ts";
import { writeCompositorFiles, writeHomeFiles } from "./look.ts";
import { connectVirtualPointer, type VirtualPointer } from "./virtualPointer.ts";
import { connectWayland, type WaylandConnection } from "./wayland.ts";

/**
 * A desktop of its own for each bot (docs/bot-desktops.md): a headless Wayland session per bot,
 * with its own screen, pointer and keyboard and its own home folder under
 * `<data>/desktops/<botId>/home` (browser profiles, logins, app settings). Started when first
 * needed, stopped after IDLE_MS with no computer actions and nobody watching; files persist.
 *
 * It looks and works like a computer (see look.ts): labwc for windows that move, minimize,
 * maximize and close, plus XFCE's wallpaper and dock when xfdesktop and xfce4-panel are
 * installed, each on a private session bus. Without labwc, sway is used (tiled windows).
 * Linux only, and needs `grim` and `wtype` (which computer use needs anyway).
 */
export const WIDTH = 1920;
export const HEIGHT = 1080;
export const OUTPUT = "HEADLESS-1";
const IDLE_MS = 15 * 60_000;
const START_TIMEOUT_MS = 15_000;
/** Parts of the desktop itself, not windows a bot would use. */
const SHELL_APPS = new Set(["xfce4-panel", "xfdesktop", "wrapper-2.0"]);

interface Session {
  readonly botId: string;
  readonly process: NodeChild.ChildProcess;
  readonly bus: NodeChild.ChildProcess | null;
  readonly env: Record<string, string>;
  readonly pointer: VirtualPointer;
  readonly client: WaylandConnection;
  readonly toplevels: Toplevels;
  readonly computer: ComputerShape;
  /** Apps started on the desktop (by the dock's launcher, a bot or the Open menu). */
  readonly children: Set<NodeChild.ChildProcess>;
  lastUsed: number;
  viewers: number;
}

export interface DesktopsShape {
  /** Whether bots can have desktops of their own on this gateway, and why not. */
  readonly availability: { readonly ok: boolean; readonly detail: string };
  /** The bot's desktop, started if it isn't running. */
  readonly computerFor: (botId: string) => Effect.Effect<ComputerShape, GatewayError>;
  /** Someone is watching (screen stream): keeps it from idling out. Returns a release. */
  readonly watch: (botId: string) => () => void;
  readonly isRunning: (botId: string) => boolean;
  readonly stop: (botId: string) => Effect.Effect<void>;
  /**
   * Replace a bot's desktop with a copy of another's (its home folder: logins, settings,
   * downloads; caches and the browser's lock files are skipped), or with an empty one when
   * `fromBotId` is null. The bot's desktop is stopped first; its old folder isn't kept.
   */
  readonly replace: (botId: string, fromBotId: string | null) => Effect.Effect<void, GatewayError>;
  /** A deleted bot's desktop: stopped and its folder removed. */
  readonly remove: (botId: string) => Effect.Effect<void>;
}

export class Desktops extends Context.Service<Desktops, DesktopsShape>()("open-bot/Desktops") {}

const fail = (message: string) => new GatewayError({ message });

const PAINT_TIMEOUT_MS = 6000;

/** Resolves once the wallpaper is up (the top of the screen isn't black), or at `until`. */
const waitForPaint = async (grim: string, env: Record<string, string>, until: number) => {
  while (Date.now() < until) {
    const r = await runBuffer(grim, ["-t", "ppm", "-s", "0.05", "-o", OUTPUT, "-"], env);
    // Binary PPM: three header lines ("P6", "w h", "255"), then RGB bytes.
    let at = 0;
    for (let lines = 0; lines < 3 && at < r.stdout.length; at++) if (r.stdout[at] === 0x0a) lines++;
    // The top third: the dock (at the bottom) draws first and isn't the whole desktop.
    const pixels = r.stdout.subarray(at);
    if (r.code === 0 && pixels.subarray(0, Math.floor(pixels.length / 3)).some((b) => b > 24))
      return;
    await new Promise((done) => setTimeout(done, 150));
  }
};

const waitFor = async (check: () => boolean, until: number, alive: () => boolean) => {
  while (Date.now() < until && alive()) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return check();
};

export const make = Effect.gen(function* () {
  const config = yield* GatewayConfig;
  const store = yield* Store;
  const root = NodePath.join(config.dataDir, "desktops");
  const tools = {
    labwc: which("labwc"),
    sway: which("sway"),
    grim: which("grim"),
    wtype: which("wtype"),
    bus: which("dbus-daemon"),
    xfdesktop: which("xfdesktop"),
    panel: which("xfce4-panel"),
  };
  const compositor = tools.labwc ? "labwc" : tools.sway ? "sway" : null;
  const missing = [
    ...(compositor ? [] : ["labwc (or sway)"]),
    ...(tools.grim ? [] : ["grim"]),
    ...(tools.wtype ? [] : ["wtype"]),
  ];
  const availability =
    process.platform !== "linux"
      ? { ok: false, detail: "Needs a Linux gateway." }
      : missing.length
        ? { ok: false, detail: `Needs ${missing.join(", ")} on the gateway.` }
        : { ok: true, detail: "" };
  /** XFCE's wallpaper and dock (they keep their settings on a session bus). */
  const xfce = Boolean(tools.bus && tools.xfdesktop && tools.panel);

  const sessions = new Map<string, Session>();
  const starting = new Map<string, Promise<Session>>();

  const dirFor = (botId: string) => {
    if (!/^[A-Za-z0-9-]+$/.test(botId)) throw new Error("bad bot id");
    return NodePath.join(root, botId);
  };

  const start = async (botId: string): Promise<Session> => {
    // The last session must be gone first: its browser still holds the profile.
    await waitStopped(botId).catch(() => {});
    const dir = dirFor(botId);
    const home = NodePath.join(dir, "home");
    NodeFS.mkdirSync(home, { recursive: true, mode: 0o700 });
    const sessionFile = NodePath.join(dir, "session");
    NodeFS.rmSync(sessionFile, { force: true });
    const runtime = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 1000}`;
    const terminal = dockApp("terminal")?.command ?? null;
    const log = NodeFS.openSync(NodePath.join(dir, "desktop.log"), "w");
    const children = new Set<NodeChild.ChildProcess>();
    const cleanup: Array<() => void> = [() => NodeFS.closeSync(log)];
    const abort = (message: string): never => {
      for (const f of cleanup.splice(0).reverse()) f();
      throw new Error(message);
    };

    // A clean environment: the bot's own home and session bus, nothing from the host's session.
    const base: Record<string, string> = {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      LANG: process.env.LANG ?? "C.UTF-8",
      HOME: home,
      USER: process.env.USER ?? NodeOS.userInfo().username,
      XDG_RUNTIME_DIR: runtime,
      XDG_CONFIG_HOME: NodePath.join(home, ".config"),
      XDG_DATA_HOME: NodePath.join(home, ".local/share"),
      XDG_CACHE_HOME: NodePath.join(home, ".cache"),
      XDG_SESSION_TYPE: "wayland",
      // Settings live in the home (see look.ts), not in a dconf service.
      GSETTINGS_BACKEND: "keyfile",
      XDG_CURRENT_DESKTOP: compositor === "labwc" ? "XFCE:labwc:wlroots" : "XFCE:sway:wlroots",
    };
    if (process.env.TZ) base.TZ = process.env.TZ;

    let bus: NodeChild.ChildProcess | null = null;
    if (tools.bus) {
      const busPath = NodePath.join(runtime, `open-bot-desktop-${botId}.bus`);
      NodeFS.rmSync(busPath, { force: true });
      const b = NodeChild.spawn(
        tools.bus,
        ["--session", "--nofork", "--nopidfile", `--address=unix:path=${busPath}`],
        { env: base, stdio: ["ignore", "ignore", log] },
      );
      bus = b;
      cleanup.push(() => b.kill("SIGTERM"));
      if (
        !(await waitFor(
          () => NodeFS.existsSync(busPath),
          Date.now() + 3000,
          () => b.exitCode === null,
        ))
      )
        abort("the bot's desktop couldn't start its session bus");
      base.DBUS_SESSION_BUS_ADDRESS = `unix:path=${busPath}`;
    }
    // App settings (and the dock's, for when XFCE is installed) live in the bot's home.
    writeHomeFiles(home);

    let child: NodeChild.ChildProcess;
    const headless = {
      WLR_BACKENDS: "headless",
      WLR_RENDERER: "pixman",
      WLR_LIBINPUT_NO_DEVICES: "1",
    };
    if (compositor === "labwc") {
      const configDir = NodePath.join(dir, "labwc");
      writeCompositorFiles(configDir, { sessionFile, terminal });
      child = NodeChild.spawn(tools.labwc!, ["-C", configDir], {
        // Apps it starts (a terminal, a file manager) open in the bot's home.
        cwd: home,
        env: { ...base, ...headless },
        stdio: ["ignore", "ignore", log],
      });
    } else {
      const configFile = NodePath.join(dir, "sway.config");
      NodeFS.writeFileSync(
        configFile,
        [
          "# Written by the Open Bot gateway for this bot's desktop.",
          `output ${OUTPUT} resolution ${WIDTH}x${HEIGHT} position 0 0`,
          "default_border pixel 1",
          "focus_follows_mouse no",
          `exec sh -c 'printf "%s %s\\n" "$WAYLAND_DISPLAY" "$SWAYSOCK" > ${sessionFile}'`,
          "",
        ].join("\n"),
      );
      child = NodeChild.spawn(tools.sway!, ["-c", configFile], {
        cwd: home,
        env: { ...base, ...headless },
        stdio: ["ignore", "ignore", log],
      });
    }
    cleanup.push(() => child.kill("SIGTERM"));

    let line = "";
    await waitFor(
      () => {
        try {
          line = NodeFS.readFileSync(sessionFile, "utf8").trim();
        } catch {
          // not written yet
        }
        return line !== "";
      },
      Date.now() + START_TIMEOUT_MS,
      () => child.exitCode === null,
    );
    const [display = "", second = ""] = line.split(" ");
    if (!display) abort("the bot's desktop didn't start (see desktop.log in its folder)");
    const env: Record<string, string> = { ...base, WAYLAND_DISPLAY: display };
    if (compositor === "sway") env.SWAYSOCK = second;
    else if (second) env.DISPLAY = second; // labwc's X server, for X-only apps
    const socket = NodePath.join(runtime, display);

    const client = await connectWayland(socket).catch((e: unknown) =>
      abort(`the bot's desktop didn't answer: ${(e as Error).message}`),
    );
    cleanup.push(() => client.close());
    // A headless output starts at 1280×720; sway's config already sets the size.
    if (compositor === "labwc")
      await setOutputMode(client, WIDTH, HEIGHT).catch((e: unknown) => abort((e as Error).message));
    const toplevels = await trackToplevels(client).catch((e: unknown) =>
      abort((e as Error).message),
    );
    const pointer = await connectVirtualPointer(socket, { width: WIDTH, height: HEIGHT }).catch(
      (e: unknown) => abort((e as Error).message),
    );

    const launch = (command: string) => {
      const app = NodeChild.spawn("sh", ["-c", command], {
        cwd: home,
        env,
        detached: true,
        stdio: ["ignore", "ignore", log],
      });
      children.add(app);
      app.once("exit", () => children.delete(app));
      app.once("error", () => children.delete(app));
      app.unref();
    };
    if (xfce) {
      launch("exec xfdesktop");
      launch("exec xfce4-panel");
      // Don't hand out a black screen: a bot's first screenshot should show the desktop.
      await waitForPaint(tools.grim!, env, Date.now() + PAINT_TIMEOUT_MS);
    }

    const session: Session = {
      botId,
      process: child,
      bus,
      env,
      pointer,
      client,
      toplevels,
      children,
      computer: desktopComputer({
        env,
        pointer,
        toplevels,
        launch,
        tools,
        used: () => (session.lastUsed = Date.now()),
      }),
      lastUsed: Date.now(),
      viewers: 0,
    };
    child.on("exit", () => {
      pointer.close();
      client.close();
      if (sessions.get(botId) === session) sessions.delete(botId);
      endSession(session);
      NodeFS.closeSync(log);
    });
    sessions.set(botId, session);
    return session;
  };

  /** After the compositor exits: its apps (they've lost their screen) and the session bus. */
  const endSession = (s: Session) => {
    for (const app of s.children) {
      try {
        if (app.pid) process.kill(-app.pid, "SIGTERM");
      } catch {
        // already gone
      }
    }
    s.children.clear();
    s.bus?.kill("SIGTERM");
  };

  /** Bots whose desktop should stay up (their "Keep desktop running" setting). */
  const keepRunning = new Set<string>();
  const runSync = Effect.runSyncWith(yield* Effect.context<never>());
  const refreshKeepRunning = () => {
    const bots = runSync(store.listBots);
    keepRunning.clear();
    for (const b of bots) if (b.keepDesktopRunning) keepRunning.add(b.id);
  };

  /** Resolves once the bot's compositor has exited (or wasn't running). */
  const waitStopped = (botId: string) =>
    new Promise<void>((resolve, reject) => {
      const s = stopping.get(botId);
      if (!s || s.exitCode !== null) return resolve();
      const t = setTimeout(() => reject(new Error("timeout")), 10_000);
      s.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  const stopping = new Map<string, NodeChild.ChildProcess>();

  const stopNow = (botId: string, graceful = true) => {
    const s = sessions.get(botId);
    if (!s) return;
    sessions.delete(botId);
    stopping.set(botId, s.process);
    // Close the windows first, so apps exit cleanly (a browser killed with its screen asks to
    // restore its tabs next time), then the compositor; kill it if it doesn't exit.
    const open = graceful ? s.toplevels.list().filter((t) => !SHELL_APPS.has(t.appId)) : [];
    for (const t of open) s.toplevels.close(t.id);
    const finish = () => {
      s.pointer.close();
      s.client.close();
      s.process.kill("SIGTERM");
      setTimeout(() => s.process.exitCode === null && s.process.kill("SIGKILL"), 3000).unref();
      // The gateway may be exiting, too soon to see the compositor go: end the rest now.
      if (!graceful) endSession(s);
    };
    if (open.length) setTimeout(finish, 2000);
    else finish();
  };

  // Idle desktops go; their files stay.
  const reaper = setInterval(() => {
    try {
      refreshKeepRunning();
    } catch {
      // keep the last known settings
    }
    const now = Date.now();
    for (const s of sessions.values())
      if (s.viewers === 0 && now - s.lastUsed > IDLE_MS && !keepRunning.has(s.botId))
        stopNow(s.botId);
  }, 60_000);
  reaper.unref();
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      clearInterval(reaper);
      for (const id of sessions.keys()) stopNow(id, false);
    }),
  );

  return Desktops.of({
    availability,
    computerFor: (botId) =>
      Effect.gen(function* () {
        if (!availability.ok) return yield* fail(availability.detail);
        const live = sessions.get(botId);
        if (
          live &&
          live.process.exitCode === null &&
          !live.pointer.closed() &&
          !live.client.closed()
        ) {
          live.lastUsed = Date.now();
          return live.computer;
        }
        if (live) stopNow(botId);
        let pending = starting.get(botId);
        if (!pending) {
          pending = start(botId).finally(() => starting.delete(botId));
          starting.set(botId, pending);
        }
        const session = yield* Effect.tryPromise({
          try: () => pending!,
          catch: (e) => fail(`Couldn't start the bot's desktop: ${(e as Error).message ?? e}`),
        });
        return session.computer;
      }),
    watch: (botId) => {
      const s = sessions.get(botId);
      if (!s) return () => {};
      s.viewers++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        s.viewers = Math.max(0, s.viewers - 1);
        s.lastUsed = Date.now();
      };
    },
    isRunning: (botId) => sessions.has(botId),
    stop: (botId) => Effect.sync(() => stopNow(botId)),
    replace: (botId, fromBotId) =>
      Effect.gen(function* () {
        if (fromBotId === botId) return yield* fail("A bot's desktop can't be copied onto itself.");
        const from = fromBotId === null ? null : NodePath.join(dirFor(fromBotId), "home");
        if (from !== null && !NodeFS.existsSync(from))
          return yield* fail(
            "That bot's desktop hasn't been used yet, so there's nothing to copy.",
          );
        stopNow(botId);
        yield* Effect.tryPromise({
          try: () => waitStopped(botId),
          catch: () => fail("The bot's desktop didn't stop."),
        });
        yield* Effect.try({
          try: () => {
            const home = NodePath.join(dirFor(botId), "home");
            NodeFS.rmSync(home, { recursive: true, force: true });
            if (from === null) NodeFS.mkdirSync(home, { recursive: true, mode: 0o700 });
            else NodeFS.cpSync(from, home, { recursive: true, filter: copyable });
          },
          catch: (e) => fail(`Couldn't replace the desktop: ${(e as Error).message ?? e}`),
        });
      }),
    remove: (botId) =>
      Effect.promise(async () => {
        stopNow(botId);
        await waitStopped(botId).catch(() => {});
        NodeFS.rmSync(dirFor(botId), { recursive: true, force: true });
      }),
  });
});

export const layer = Layer.effect(Desktops, make);

// ── the Computer for one bot desktop ──────────────────────────────────────────
function desktopComputer(opts: {
  readonly env: Record<string, string>;
  readonly pointer: VirtualPointer;
  readonly toplevels: Toplevels;
  readonly launch: (command: string) => void;
  readonly tools: { readonly grim: string | null; readonly wtype: string | null };
  readonly used: () => void;
}): ComputerShape {
  const { env, pointer, toplevels, tools, used } = opts;
  const display: Display = {
    name: OUTPUT,
    x: 0,
    y: 0,
    width: WIDTH,
    height: HEIGHT,
    focused: true,
  };
  const held = new Set<string>(); // modifiers held during Take control
  const buttons = new Set<"left" | "right" | "middle">();
  const lock = Semaphore.makeUnsafe(1);

  const exec = (cmd: string | null, args: ReadonlyArray<string>, what: string, input?: string) =>
    Effect.gen(function* () {
      if (!cmd) return yield* fail(`${what}: required tool is not installed on the gateway`);
      const r = yield* Effect.promise(() =>
        run(cmd, args, { env, ...(input !== undefined ? { input } : {}) }),
      );
      if (r.code !== 0)
        return yield* fail(`${what} failed: ${r.stderr.trim() || `exit ${r.code}`}`);
      return r.stdout;
    });
  // A short pause first: each wtype run is a new keyboard, and apps need a moment to load its
  // layout before the first key (with none, the first character is lost). 10 ms delivered 50 of
  // 50 keys in testing (3 ms did too); 60 ms made each key take ~85 ms, which felt laggy.
  const wtype = (args: ReadonlyArray<string>, what: string, input?: string) =>
    exec(tools.wtype, ["-s", "10", ...args], what, input);

  const capture = (req: ScreenRequest) =>
    Effect.gen(function* () {
      if (!tools.grim) return yield* fail("grim is not installed on the gateway");
      const scale = Math.min(1, Math.max(0.1, req.scale));
      const quality = Math.round(Math.min(95, Math.max(10, req.quality)));
      const r = yield* Effect.promise(() =>
        runBuffer(
          tools.grim!,
          ["-t", "jpeg", "-q", String(quality), "-s", String(scale), "-o", OUTPUT, "-"],
          env,
        ),
      );
      if (r.code !== 0 || r.stdout.length === 0)
        return yield* fail(`screen capture failed: ${r.stderr.trim()}`);
      used();
      return {
        display: OUTPUT,
        width: WIDTH,
        height: HEIGHT,
        mime: "image/jpeg",
        data: r.stdout.toString("base64"),
        at: Date.now(),
      } satisfies ScreenFrame;
    });

  const click = (b: "left" | "right" | "middle", double: boolean) =>
    Effect.promise(async () => {
      for (let i = 0; i < (double ? 2 : 1); i++) {
        pointer.button(b, true);
        pointer.button(b, false);
        if (double) await new Promise((r) => setTimeout(r, 60));
      }
    });

  const runInput = (action: InputAction): Effect.Effect<void, GatewayError> => {
    used();
    switch (action._tag) {
      case "Move":
        return Effect.sync(() => pointer.move(action.x, action.y));
      case "Click":
        return Effect.gen(function* () {
          pointer.move(action.x, action.y);
          yield* click(action.button, action.double);
        });
      case "Button":
        return Effect.sync(() => {
          pointer.move(action.x, action.y);
          pointer.button(action.button, action.down);
          if (action.down) buttons.add(action.button);
          else buttons.delete(action.button);
        });
      case "Scroll":
        return Effect.sync(() => {
          if (action.x !== null && action.y !== null) pointer.move(action.x, action.y);
          pointer.wheel(action.dy);
        });
      case "Type":
        return Effect.asVoid(wtype(["-"], "type", action.text));
      case "Key":
        return Effect.asVoid(wtype(comboToWtypeArgs(action.combo), `key ${action.combo}`));
      case "KeyCode":
        return Effect.gen(function* () {
          const modifier = MODIFIERS[action.code];
          if (modifier) {
            if (action.down) held.add(modifier);
            else held.delete(modifier);
            return;
          }
          const keysym = keysymFor(action.code);
          if (!action.down || !keysym) return;
          yield* wtype(chordArgs(keysym, held), "key");
        });
      case "ReleaseAll":
        return Effect.sync(() => {
          held.clear();
          for (const b of buttons) pointer.button(b, false);
          buttons.clear();
        });
    }
  };

  const windows = Effect.sync((): ReadonlyArray<WindowInfo> =>
    toplevels
      .list()
      .filter((t) => !SHELL_APPS.has(t.appId))
      .map((t) => ({
        address: String(t.id),
        title: t.title,
        app: t.appId,
        workspace: "1",
        display: OUTPUT,
        focused: t.activated,
        ...(t.minimized ? { minimized: true } : {}),
        ...(t.maximized ? { maximized: true } : {}),
      })),
  );

  return {
    sessionEnv: env,
    info: Effect.succeed({
      hostname: NodeOS.hostname(),
      displays: [display],
      canCapture: Boolean(tools.grim),
      canControl: Boolean(tools.wtype),
      canTerminal: false,
      detail: "",
      apps: availableApps(),
    }),
    capture,
    input: (action) => lock.withPermits(1)(runInput(action)),
    windows,
    focusWindow: (address) =>
      Effect.gen(function* () {
        const id = Number(address.replace(/\D/g, ""));
        const t = toplevels.list().find((w) => w.id === id);
        if (!t) return yield* fail(`No window ${address}: list them again with computer_windows.`);
        if (t.minimized) toplevels.setMinimized(id, false);
        toplevels.activate(id);
        used();
      }),
    launch: (command) =>
      Effect.sync(() => {
        used();
        opts.launch(command);
      }),
    screen: (req) =>
      Stream.fromEffectSchedule(
        capture(req),
        Schedule.spaced(`${Math.max(100, req.intervalMs)} millis`),
      ),
  };
}

/** What a copied desktop leaves out: caches (rebuilt on use) and the browser's lock files. */
const SKIP =
  /(^|\/)(\.cache|Cache|Code Cache|GPUCache|ShaderCache|GrShaderCache|DawnCache|Crashpad|Singleton(Lock|Socket|Cookie))$/;
export const copyable = (path: string) => !SKIP.test(path);
