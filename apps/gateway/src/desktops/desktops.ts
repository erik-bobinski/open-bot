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

import type { ComputerShape, WindowInfo } from "../computer.ts";
import { GatewayConfig } from "../config.ts";
import { Store } from "../store.ts";
import { runBuffer, which } from "../providers/process.ts";
import { availableApps, dockApp } from "../launchApps.ts";
import { screenshot } from "../screenshot.ts";
import { closing } from "./closing.ts";
import { setOutputMode, type Toplevels, trackToplevels } from "./desktopClient.ts";
import { writeCompositorFiles, writeHomeFiles } from "./look.ts";
import { addVirtualKeyboard, type VirtualKeyboard } from "./virtualKeyboard.ts";
import { addVirtualPointer, type VirtualPointer } from "./virtualPointer.ts";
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
 * Linux only, and needs `grim` (which computer use needs anyway).
 */
export const WIDTH = 1920;
export const HEIGHT = 1080;
export const OUTPUT = "HEADLESS-1";
const IDLE_MS = 15 * 60_000;
/** Used this recently, a desktop isn't closed for an update. */
const IN_USE_MS = 3 * 60_000;
/** How long apps get to close when their desktop does. A browser that's still starting needs most. */
export const CLOSE_TIMEOUT_MS = 20_000;
const START_TIMEOUT_MS = 15_000;
/** Parts of the desktop itself, not windows a bot would use. */
const SHELL_APPS = new Set(["xfce4-panel", "xfdesktop", "wrapper-2.0"]);

interface Session {
  readonly botId: string;
  readonly process: NodeChild.ChildProcess;
  readonly bus: NodeChild.ChildProcess | null;
  readonly env: Record<string, string>;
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
  /** Bots whose desktop someone is watching, or used in the last minutes. */
  readonly inUse: () => ReadonlyArray<string>;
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

/** Where Chromium and its relatives keep a profile, in a home's .config. */
const PROFILES = ["chromium", "google-chrome", "BraveSoftware/Brave-Browser"];
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** The browser with a profile in this home open: its lock names the process, "<host>-<pid>". */
const browserIn = (home: string): number | null => {
  for (const profile of PROFILES)
    try {
      const lock = NodeFS.readlinkSync(NodePath.join(home, ".config", profile, "SingletonLock"));
      const pid = Number(lock.slice(lock.lastIndexOf("-") + 1));
      if (alive(pid)) return pid; // else it was left by a browser that's gone
    } catch {
      // not this one
    }
  return null;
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
    bus: which("dbus-daemon"),
    xfdesktop: which("xfdesktop"),
    panel: which("xfce4-panel"),
  };
  const compositor = tools.labwc ? "labwc" : tools.sway ? "sway" : null;
  const missing = [...(compositor ? [] : ["labwc (or sway)"]), ...(tools.grim ? [] : ["grim"])];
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
      // Only this: with "wlroots" or "sway" in it, the portal starts another desktop's helper
      // (Hyprland's, where that's installed), which crashes when this one closes.
      XDG_CURRENT_DESKTOP: "XFCE",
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
    // Both before any app starts, and there for as long as the desktop runs: an app that opens
    // before there's a keyboard loses the first key. One connection, so clicks and keys arrive in
    // the order they were sent.
    const keyboard = await addVirtualKeyboard(client).catch((e: unknown) =>
      abort((e as Error).message),
    );
    const pointer = await addVirtualPointer(client, { width: WIDTH, height: HEIGHT }).catch(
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
      client,
      toplevels,
      children,
      computer: desktopComputer({
        env,
        pointer,
        keyboard,
        toplevels,
        launch,
        tools,
        used: () => (session.lastUsed = Date.now()),
      }),
      lastUsed: Date.now(),
      viewers: 0,
    };
    child.on("exit", () => {
      client.close();
      if (sessions.get(botId) === session) sessions.delete(botId);
      endSession(session);
      NodeFS.closeSync(log);
    });
    sessions.set(botId, session);
    return session;
  };

  const endApps = (s: Session) => {
    for (const app of s.children) {
      try {
        if (app.pid) process.kill(-app.pid, "SIGTERM");
      } catch {
        // already gone
      }
    }
    s.children.clear();
  };
  /** After the compositor exits: its apps (they've lost their screen) and the session bus. */
  const endSession = (s: Session) => {
    endApps(s);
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
      const t = setTimeout(() => reject(new Error("timeout")), CLOSE_TIMEOUT_MS + 5000);
      s.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  const stopping = new Map<string, NodeChild.ChildProcess>();

  /** The windows of apps, not the desktop's own. */
  const openWindows = (s: Session) => s.toplevels.list().filter((t) => !SHELL_APPS.has(t.appId));

  /**
   * Closes the apps' windows and waits for the apps to be done: a browser saves its sign-ins after its
   * window is gone, and crashes instead if it loses the screen meanwhile. How long that takes depends on
   * the machine; one that's stuck doesn't get forever.
   */
  const closeWindows = async (s: Session) => {
    const done = closing({
      windows: () => openWindows(s).map((t) => t.id),
      close: (window) => s.toplevels.close(window),
      browser: () => browserIn(s.env.HOME!),
      alive,
    });
    await waitFor(done, Date.now() + CLOSE_TIMEOUT_MS, () => s.process.exitCode === null);
  };

  const stopNow = (botId: string) => {
    const s = sessions.get(botId);
    if (!s) return;
    sessions.delete(botId);
    stopping.set(botId, s.process);
    // The apps first, then the compositor; kill it if it doesn't exit.
    void closeWindows(s).then(() => {
      s.client.close();
      s.process.kill("SIGTERM");
      setTimeout(() => s.process.exitCode === null && s.process.kill("SIGKILL"), 2000).unref();
    });
  };

  /** The gateway is exiting: every desktop, now, and nothing left running. */
  const stopAll = async () => {
    const all = [...sessions.values()];
    sessions.clear();
    await Promise.all(all.map(closeWindows));
    const apps = all.flatMap((s) => [...s.children]);
    for (const s of all) endApps(s);
    const gone = () => apps.every((app) => app.exitCode !== null || app.signalCode !== null);
    await waitFor(gone, Date.now() + 1500, () => true);
    for (const s of all) {
      s.client.close();
      s.process.kill("SIGTERM");
      s.bus?.kill("SIGTERM");
    }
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
    Effect.promise(() => {
      clearInterval(reaper);
      return stopAll();
    }),
  );

  return Desktops.of({
    availability,
    computerFor: (botId) =>
      Effect.gen(function* () {
        if (!availability.ok) return yield* fail(availability.detail);
        const live = sessions.get(botId);
        if (live && live.process.exitCode === null && !live.client.closed()) {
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
    inUse: () =>
      [...sessions.values()]
        .filter((s) => s.viewers > 0 || Date.now() - s.lastUsed < IN_USE_MS)
        .map((s) => s.botId),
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
  readonly keyboard: VirtualKeyboard;
  readonly toplevels: Toplevels;
  readonly launch: (command: string) => void;
  readonly tools: { readonly grim: string | null };
  readonly used: () => void;
}): ComputerShape {
  const { env, pointer, keyboard, toplevels, tools, used } = opts;
  const display: Display = {
    name: OUTPUT,
    x: 0,
    y: 0,
    width: WIDTH,
    height: HEIGHT,
    focused: true,
  };
  const buttons = new Set<"left" | "right" | "middle">();
  const lock = Semaphore.makeUnsafe(1);

  const keys = (what: string, run: () => void | Promise<void>) =>
    Effect.tryPromise({
      try: async () => run(),
      catch: (e) => fail(`${what} failed: ${(e as Error).message}`),
    });

  const capture = (req: ScreenRequest) =>
    Effect.gen(function* () {
      if (!tools.grim) return yield* fail("grim is not installed on the gateway");
      const r = yield* Effect.promise(() =>
        screenshot(tools.grim!, { output: OUTPUT, scale: req.scale, quality: req.quality }, env),
      );
      if (r.code !== 0 || r.stdout.length === 0)
        return yield* fail(`screen capture failed: ${r.stderr.trim()}`);
      used();
      return {
        display: OUTPUT,
        width: WIDTH,
        height: HEIGHT,
        mime: r.mime,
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
        return keys("type", () => keyboard.type(action.text));
      case "Key":
        return keys("key", () => keyboard.press(action.combo));
      case "KeyCode":
        return keys("key", () => keyboard.key(action.code, action.down));
      case "ReleaseAll":
        return Effect.sync(() => {
          keyboard.releaseAll();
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
      canControl: true,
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
