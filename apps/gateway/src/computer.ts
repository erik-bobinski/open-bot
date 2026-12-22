import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  type ComputerInfo,
  type Display,
  GatewayError,
  type InputAction,
  type MouseButton,
  type ScreenFrame,
  type ScreenRequest,
} from "@open-bot/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { addVirtualKeyboard, type VirtualKeyboard } from "./desktops/virtualKeyboard.ts";
import { connectWayland, type WaylandConnection } from "./desktops/wayland.ts";
import { availableApps } from "./launchApps.ts";
import { run, runBuffer, which } from "./providers/process.ts";

/**
 * Remote control of the gateway host's live Wayland session (Hyprland):
 * - screen: `grim` JPEG snapshots of a monitor, streamed as frames
 * - pointer: `hyprctl dispatch movecursor` + `ydotool click` (via the user's ydotoold)
 * - keyboard: a virtual one with a real layout (see desktops/virtualKeyboard.ts), or `ydotool` for
 *   the raw keys of Take control
 * The same primitives back the bots' own computer-use tools (see mcp/computerServer.ts).
 */
export interface WindowInfo {
  readonly address: string;
  readonly title: string;
  readonly app: string;
  readonly workspace: string;
  readonly display: string;
  /** Position and size in display pixels, when the desktop reports them (a bot's own doesn't). */
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly focused: boolean;
  readonly minimized?: boolean;
  readonly maximized?: boolean;
}

export interface ComputerShape {
  readonly info: Effect.Effect<ComputerInfo>;
  readonly screen: (req: ScreenRequest) => Stream.Stream<ScreenFrame, GatewayError>;
  readonly capture: (req: ScreenRequest) => Effect.Effect<ScreenFrame, GatewayError>;
  readonly input: (action: InputAction) => Effect.Effect<void, GatewayError>;
  readonly windows: Effect.Effect<ReadonlyArray<WindowInfo>, GatewayError>;
  readonly focusWindow: (address: string) => Effect.Effect<void, GatewayError>;
  /** Start a GUI app in the session (`hyprctl dispatch exec`). */
  readonly launch: (command: string) => Effect.Effect<void, GatewayError>;
  /** Env with the live Wayland/Hyprland session (for helpers like the video encoder). */
  readonly sessionEnv: Record<string, string>;
}

export class Computer extends Context.Service<Computer, ComputerShape>()("open-bot/Computer") {}

const runtimeDir = () => process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 1000}`;

/**
 * A systemd user service doesn't inherit the compositor's env, so find the live Hyprland
 * instance + Wayland socket ourselves.
 */
const sessionEnv = (): Record<string, string> => {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  const rt = runtimeDir();
  env.XDG_RUNTIME_DIR = rt;
  if (!env.HYPRLAND_INSTANCE_SIGNATURE) {
    try {
      const dir = NodePath.join(rt, "hypr");
      const live = NodeFS.readdirSync(dir)
        .map((name) => ({ name, mtime: NodeFS.statSync(NodePath.join(dir, name)).mtimeMs }))
        .filter((d) => NodeFS.existsSync(NodePath.join(dir, d.name, ".socket.sock")))
        .sort((a, b) => b.mtime - a.mtime)[0];
      if (live) env.HYPRLAND_INSTANCE_SIGNATURE = live.name;
    } catch {
      // not Hyprland
    }
  }
  if (!env.WAYLAND_DISPLAY) {
    try {
      const sock = NodeFS.readdirSync(rt).find((n) => /^wayland-\d+$/.test(n));
      if (sock) env.WAYLAND_DISPLAY = sock;
    } catch {
      // no wayland
    }
  }
  if (!env.YDOTOOL_SOCKET) {
    const s = NodePath.join(rt, ".ydotool_socket");
    if (NodeFS.existsSync(s)) env.YDOTOOL_SOCKET = s;
  }
  return env;
};

/** How long the virtual keyboard stays plugged in after the last thing typed. */
const KEYBOARD_IDLE_MS = 10_000;

const BUTTONS = { left: "0xC0", right: "0xC1", middle: "0xC2" } as const;
const fail = (message: string) => new GatewayError({ message });

/** Quote a value as a Lua string literal. */
export const luaString = (value: string) =>
  `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;

const parseJson = (text: string): any => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** `hyprctl clients -j` → windows in display-local pixels. */
export const parseWindows = (
  clientsJson: string,
  activeJson: string,
  ds: ReadonlyArray<Display>,
): ReadonlyArray<WindowInfo> => {
  const activeAddress = String(parseJson(activeJson)?.address ?? "");
  const clients = parseJson(clientsJson);
  if (!Array.isArray(clients)) return [];
  return clients
    .filter((c) => c.mapped !== false && !c.hidden)
    .map((c): WindowInfo => {
      const [x, y] = c.at ?? [0, 0];
      const [width, height] = c.size ?? [0, 0];
      const d = ds.find((m) => x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height);
      return {
        address: String(c.address),
        title: String(c.title ?? ""),
        app: String(c.class ?? c.initialClass ?? ""),
        workspace: String(c.workspace?.name ?? c.workspace?.id ?? ""),
        display: d?.name ?? "",
        x: d ? x - d.x : x,
        y: d ? y - d.y : y,
        width,
        height,
        focused: String(c.address) === activeAddress,
      };
    });
};

/** One request over Hyprland's IPC socket (what hyprctl does), ~1ms instead of a process spawn. */
const hyprIpc = (env: Record<string, string>, command: string): Promise<string | null> =>
  new Promise((resolve) => {
    const sig = env.HYPRLAND_INSTANCE_SIGNATURE;
    if (!sig) return resolve(null);
    const sock = NodeNet.createConnection(NodePath.join(runtimeDir(), "hypr", sig, ".socket.sock"));
    let out = "";
    const timer = setTimeout(() => {
      sock.destroy();
      resolve(null);
    }, 2000);
    sock.on("connect", () => sock.write(command));
    sock.on("data", (d) => (out += d.toString("utf8")));
    sock.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    sock.on("close", () => {
      clearTimeout(timer);
      resolve(out);
    });
  });

/** evdev button codes understood by `ydotool click`: 0x40 = press only, 0x80 = release only. */
const BUTTON_INDEX = { left: 0, right: 1, middle: 2 } as const;

export const make = Effect.gen(function* () {
  const env = sessionEnv();
  // Input must reach the desktop in the order it was sent; RPC handlers run concurrently.
  const inputLock = yield* Semaphore.make(1);
  const held = { keys: new Set<number>(), buttons: new Set<MouseButton>() };
  const tools = {
    grim: which("grim"),
    hyprctl: which("hyprctl"),
    ydotool: which("ydotool"),
  };

  // Monitor layout rarely changes; cache it briefly so pointer moves don't query it every time.
  let displayCache: { at: number; value: ReadonlyArray<Display> } | null = null;
  const displays = Effect.promise(async (): Promise<ReadonlyArray<Display>> => {
    if (displayCache && Date.now() - displayCache.at < 2000) return displayCache.value;
    const viaSocket = await hyprIpc(env, "j/monitors");
    const raw =
      viaSocket ??
      (tools.hyprctl ? (await run(tools.hyprctl, ["monitors", "-j"], { env })).stdout : "[]");
    try {
      const value = (JSON.parse(raw) as Array<any>).map((m) => ({
        name: String(m.name),
        x: Number(m.x),
        y: Number(m.y),
        width: Math.round(Number(m.width) / Number(m.scale || 1)),
        height: Math.round(Number(m.height) / Number(m.scale || 1)),
        focused: Boolean(m.focused),
      }));
      displayCache = { at: Date.now(), value };
      return value;
    } catch {
      return [];
    }
  });

  const resolveDisplay = (name: string | null) =>
    displays.pipe(
      Effect.flatMap((ds) => {
        const d =
          (name ? ds.find((x) => x.name === name) : undefined) ??
          ds.find((x) => x.focused) ??
          ds[0];
        return d
          ? Effect.succeed(d)
          : Effect.fail(fail("No display found (is Hyprland running on the gateway host?)"));
      }),
    );

  const exec = (cmd: string | null, args: ReadonlyArray<string>, what: string, input?: string) =>
    Effect.gen(function* () {
      if (!cmd) return yield* fail(`${what}: required tool is not installed on the gateway host`);
      const r = yield* Effect.promise(() =>
        run(cmd, args, { env, ...(input !== undefined ? { input } : {}) }),
      );
      if (r.code !== 0)
        return yield* fail(`${what} failed: ${r.stderr.trim() || `exit ${r.code}`}`);
    });

  /**
   * Hyprland ≥ 0.56 with a Lua config takes Lua dispatcher expressions (`hl.dsp.cursor.move{…}`);
   * older/hyprlang setups take the classic `dispatch movecursor x y`. Try Lua, fall back.
   */
  const dispatch = (lua: string, legacy: ReadonlyArray<string>, what: string) =>
    Effect.gen(function* () {
      const viaSocket = yield* Effect.promise(() => hyprIpc(env, `dispatch ${lua}`));
      if (viaSocket !== null && viaSocket.trim() === "ok") return;
      const legacySocket = yield* Effect.promise(() =>
        hyprIpc(env, `dispatch ${legacy.join(" ")}`),
      );
      if (legacySocket !== null && legacySocket.trim() === "ok") return;
      if (!tools.hyprctl)
        return yield* fail(`${what}: hyprctl is not installed on the gateway host`);
      const r = yield* Effect.promise(() => run(tools.hyprctl!, ["dispatch", lua], { env }));
      if (r.code === 0 && !/^error/i.test(r.stdout.trim())) return;
      yield* exec(tools.hyprctl, ["dispatch", ...legacy], what);
    });

  const ydotool = (args: ReadonlyArray<string>, what: string) => exec(tools.ydotool, args, what);

  const button = (b: MouseButton, down: boolean) =>
    Effect.gen(function* () {
      const code = (down ? 0x40 : 0x80) | BUTTON_INDEX[b];
      yield* ydotool(["click", `0x${code.toString(16)}`], down ? "press" : "release");
      if (down) held.buttons.add(b);
      else held.buttons.delete(b);
    });

  const keyCode = (code: number, down: boolean) =>
    Effect.gen(function* () {
      const c = Math.round(code);
      if (c <= 0 || c > 767) return yield* fail(`invalid keycode ${code}`);
      yield* ydotool(["key", `${c}:${down ? 1 : 0}`], "key");
      if (down) held.keys.add(c);
      else held.keys.delete(c);
    });

  /** Lift everything we pressed, so a dropped connection never leaves super or a button stuck. */
  const releaseAll = Effect.gen(function* () {
    const keys = [...held.keys];
    const buttons = [...held.buttons];
    held.keys.clear();
    held.buttons.clear();
    if (keys.length > 0)
      yield* Effect.ignore(ydotool(["key", ...keys.map((k) => `${k}:0`)], "release keys"));
    for (const b of buttons) {
      const code = 0x80 | BUTTON_INDEX[b];
      yield* Effect.ignore(ydotool(["click", `0x${code.toString(16)}`], "release button"));
    }
  });

  const moveTo = (display: string, x: number, y: number) =>
    Effect.gen(function* () {
      const d = yield* resolveDisplay(display);
      const gx = Math.round(d.x + Math.max(0, Math.min(d.width - 1, x)));
      const gy = Math.round(d.y + Math.max(0, Math.min(d.height - 1, y)));
      yield* dispatch(
        `hl.dsp.cursor.move({ x = ${gx}, y = ${gy} })`,
        ["movecursor", String(gx), String(gy)],
        "move pointer",
      );
    });

  const captureOnce = (req: ScreenRequest) =>
    Effect.gen(function* () {
      if (!tools.grim) return yield* fail("grim is not installed on the gateway host");
      const d = yield* resolveDisplay(req.display);
      const scale = Math.min(1, Math.max(0.1, req.scale));
      const quality = Math.round(Math.min(95, Math.max(10, req.quality)));
      const r = yield* Effect.promise(() =>
        runBuffer(
          tools.grim!,
          ["-t", "jpeg", "-q", String(quality), "-s", String(scale), "-o", d.name, "-"],
          env,
        ),
      );
      if (r.code !== 0 || r.stdout.length === 0)
        return yield* fail(`screen capture failed: ${r.stderr.trim()}`);
      return {
        display: d.name,
        width: d.width,
        height: d.height,
        mime: "image/jpeg",
        data: r.stdout.toString("base64"),
        at: Date.now(),
      } satisfies ScreenFrame;
    });

  // Plugged in when a bot types, and out again after a quiet spell: it's the host's own desktop.
  let plugged: { readonly conn: WaylandConnection; readonly keyboard: VirtualKeyboard } | null =
    null;
  let unplug: NodeJS.Timeout | undefined;
  const unplugKeyboard = () => {
    clearTimeout(unplug);
    plugged?.conn.close();
    plugged = null;
  };
  const withKeyboard = (what: string, use: (k: VirtualKeyboard) => Promise<void>) =>
    Effect.tryPromise({
      try: async () => {
        clearTimeout(unplug);
        try {
          if (!plugged || plugged.conn.closed()) {
            const conn = await connectWayland(
              NodePath.resolve(runtimeDir(), env.WAYLAND_DISPLAY ?? "wayland-0"),
            );
            try {
              plugged = { conn, keyboard: await addVirtualKeyboard(conn) };
            } catch (error) {
              conn.close();
              throw error;
            }
          }
          await use(plugged.keyboard);
        } finally {
          unplug = setTimeout(unplugKeyboard, KEYBOARD_IDLE_MS).unref();
        }
      },
      catch: (e) => fail(`${what} failed: ${(e as Error).message}`),
    });

  yield* Effect.addFinalizer(() => releaseAll.pipe(Effect.andThen(Effect.sync(unplugKeyboard))));

  const runInput = (action: InputAction): Effect.Effect<void, GatewayError> => {
    switch (action._tag) {
      case "Move":
        return moveTo(action.display, action.x, action.y);
      case "Button":
        return Effect.gen(function* () {
          yield* moveTo(action.display, action.x, action.y);
          yield* button(action.button, action.down);
        });
      case "KeyCode":
        return keyCode(action.code, action.down);
      case "ReleaseAll":
        return releaseAll;
      case "Click":
        return Effect.gen(function* () {
          yield* moveTo(action.display, action.x, action.y);
          yield* ydotool(
            ["click", ...(action.double ? ["-r", "2", "-D", "60"] : []), BUTTONS[action.button]],
            "click",
          );
        });
      case "Scroll":
        return Effect.gen(function* () {
          if (action.display !== null && action.x !== null && action.y !== null)
            yield* moveTo(action.display, action.x, action.y);
          // `dy` is lines with positive = down (every client and the bots' tool); a Linux wheel
          // event's positive value is up, so flip it.
          yield* ydotool(["mousemove", "-w", "--", "0", String(-Math.round(action.dy))], "scroll");
        });
      case "Type":
        return withKeyboard("type", (k) => k.type(action.text));
      case "Key":
        return withKeyboard("key", (k) => k.press(action.combo));
    }
  };

  return Computer.of({
    sessionEnv: env,
    info: Effect.gen(function* () {
      const ds = yield* displays;
      const missing = Object.entries(tools)
        .filter(([, v]) => !v)
        .map(([k]) => k);
      return {
        hostname: NodeOS.hostname(),
        displays: ds,
        canCapture: Boolean(tools.grim) && ds.length > 0,
        canControl: Boolean(tools.hyprctl && tools.ydotool && env.YDOTOOL_SOCKET),
        canTerminal: true,
        detail: [
          missing.length ? `missing: ${missing.join(", ")}` : "",
          env.YDOTOOL_SOCKET ? "" : "ydotoold socket not found (clicks disabled)",
          ds.length ? "" : "no Hyprland displays found",
        ]
          .filter(Boolean)
          .join("; "),
        apps: availableApps(),
      };
    }),

    capture: captureOnce,

    windows: Effect.gen(function* () {
      if (!tools.hyprctl) return yield* fail("hyprctl is not installed on the gateway host");
      const [clients, active, ds] = yield* Effect.all([
        Effect.promise(() => run(tools.hyprctl!, ["clients", "-j"], { env })),
        Effect.promise(() => run(tools.hyprctl!, ["activewindow", "-j"], { env })),
        displays,
      ]);
      return parseWindows(clients.stdout, active.stdout, ds);
    }),

    focusWindow: (address) =>
      dispatch(
        `hl.dsp.focus({ window = ${luaString(`address:${address}`)} })`,
        ["focuswindow", `address:${address}`],
        "focus window",
      ),

    launch: (command) =>
      dispatch(`hl.dsp.exec_cmd(${luaString(command)})`, ["exec", command], "launch"),

    screen: (req) =>
      Stream.fromEffectSchedule(
        captureOnce(req),
        Schedule.spaced(`${Math.max(100, req.intervalMs)} millis`),
      ),

    input: (action) => inputLock.withPermits(1)(runInput(action)),
  });
});

export const layer = Layer.effect(Computer, make);
