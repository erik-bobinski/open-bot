import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";

import * as Computer from "../computer.ts";
import { remoteComputer } from "../desktops/remoteComputer.ts";

/**
 * `open-bot-gateway mcp-computer`: a stdio MCP server that gives a bot "hands" on the gateway
 * host's desktop. Each provider launches it
 * as a child (Claude `mcpServers`, Codex `mcp_servers`, ACP `session/new.mcpServers`), so the
 * provider's own approval flow gates every action and the UI shows each call as a tool card.
 *
 * Coordinates: tools take pixel coordinates in the *last screenshot's* image space; we map them
 * back to display pixels. Screenshots are downscaled to ≤ MAX_WIDTH for the model's sake.
 */
export const SERVER_NAME = "open-computer";
const MAX_WIDTH = 1280;
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly readOnly: boolean;
}

const point = {
  x: { type: "number", description: "X in screenshot pixels" },
  y: { type: "number", description: "Y in screenshot pixels" },
};
const displayProp = {
  display: { type: "string", description: "Display name; defaults to the focused one" },
};

export const TOOLS: ReadonlyArray<Tool> = [
  {
    name: "computer_screenshot",
    description:
      "Capture the host's screen. Always take a fresh screenshot before clicking, and after actions to verify they worked. Returns a JPEG; later x/y coordinates are in this image's pixel space.",
    inputSchema: { type: "object", properties: { ...displayProp } },
    readOnly: true,
  },
  {
    name: "computer_windows",
    description:
      "List open windows (address, app, title, workspace, focused, minimized/maximized; position/size in display pixels where the desktop reports it). Cheaper than a screenshot for finding apps.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
  },
  {
    name: "computer_click",
    description: "Move the pointer to (x, y) in the last screenshot's coordinates and click.",
    inputSchema: {
      type: "object",
      properties: {
        ...point,
        ...displayProp,
        button: { type: "string", enum: ["left", "right", "middle"], default: "left" },
        double: { type: "boolean", default: false },
      },
      required: ["x", "y"],
    },
    readOnly: false,
  },
  {
    name: "computer_move",
    description: "Move the pointer to (x, y) in the last screenshot's coordinates (hover).",
    inputSchema: { type: "object", properties: { ...point, ...displayProp }, required: ["x", "y"] },
    readOnly: false,
  },
  {
    name: "computer_scroll",
    description:
      "Scroll the wheel by `amount` lines (positive = down) at (x, y), or at the pointer.",
    inputSchema: {
      type: "object",
      properties: { amount: { type: "number" }, ...point, ...displayProp },
      required: ["amount"],
    },
    readOnly: false,
  },
  {
    name: "computer_type",
    description: "Type text into the focused window, as if from a keyboard.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    readOnly: false,
  },
  {
    name: "computer_key",
    description:
      'Press a key or chord using xkb names, e.g. "Return", "Escape", "Tab", "ctrl+l", "ctrl+shift+t", "super+Return", "alt+Tab".',
    inputSchema: { type: "object", properties: { combo: { type: "string" } }, required: ["combo"] },
    readOnly: false,
  },
  {
    name: "computer_focus_window",
    description: "Focus a window by its address from computer_windows.",
    inputSchema: {
      type: "object",
      properties: { address: { type: "string" } },
      required: ["address"],
    },
    readOnly: false,
  },
  {
    name: "computer_launch",
    description:
      'Launch a GUI application in the desktop session, e.g. "chromium https://example.com" or "nautilus". Returns immediately; take a screenshot to see it.',
    inputSchema: {
      type: "object",
      properties: { command: { type: "string" } },
      required: ["command"],
    },
    readOnly: false,
  },
];

/** Claude Code tool ids for the read-only tools, which bots may use without asking. */
export const READ_ONLY_TOOL_IDS = TOOLS.filter((t) => t.readOnly).map(
  (t) => `mcp__${SERVER_NAME}__${t.name}`,
);

/**
 * Every computer tool id. A bot on a desktop of its own uses all of them without asking;
 * only the host's desktop, yours, needs your OK.
 */
export const ALL_TOOL_IDS = TOOLS.map((t) => `mcp__${SERVER_NAME}__${t.name}`);

/** Whether a bot's computer actions need approval: only on your (the host's) desktop. */
export const computerAsks = (bot: { readonly computerDesktop: "own" | "mine" }): boolean =>
  bot.computerDesktop !== "own";

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** `own`: the bot's own desktop, run by the gateway; otherwise the host's live desktop. */
export interface ComputerTarget {
  readonly botId: string;
  readonly desktop: "own" | "mine";
  readonly gateway: string;
  readonly dataDir: string;
}

export const runComputerMcpServer = async (target?: ComputerTarget) => {
  const runtime = ManagedRuntime.make(Computer.layer);
  const computer =
    target?.desktop === "own"
      ? remoteComputer(target.botId, target.gateway, target.dataDir)
      : await runtime.runPromise(Effect.service(Computer.Computer));
  /** display name → downscale factor of the last screenshot */
  const scales = new Map<string, number>();
  let lastDisplay: string | null = null;

  const toDisplay = (args: any) => {
    const display = (args.display as string | undefined) ?? lastDisplay ?? "";
    const scale = scales.get(display) ?? 1;
    return { display, x: Number(args.x) / scale, y: Number(args.y) / scale };
  };
  const run = <A>(effect: Effect.Effect<A, { message: string }>) => runtime.runPromise(effect);
  const ok = (text: string): Array<Content> => [{ type: "text", text }];

  // A screenshot right after a click or keystroke can show the screen before the app has drawn
  // the result, which makes it look like the action failed. Let it settle first.
  let lastInputAt = 0;
  const SETTLE_MS = 350;
  // On My desktop, ask the gateway before acting: one bot at a time, none while the user has
  // taken control. (A bot's own desktop is checked by the gateway itself.)
  const mayAct = async () => {
    if (!target || target.desktop !== "mine" || !target.gateway) return;
    const token = NodeFS.readFileSync(NodePath.join(target.dataDir, "token"), "utf8").trim();
    const res = await fetch(`${target.gateway}/api/desktops/acquire`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ botId: target.botId }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (!res) return; // gateway unreachable: don't block the bot over it
    if (res.status === 409) throw new Error(((await res.json()) as { error: string }).error);
  };
  const call = async (name: string, args: any): Promise<Array<Content>> => {
    const acting = name !== "computer_screenshot" && name !== "computer_windows";
    if (acting) {
      await mayAct();
      lastInputAt = Date.now();
    }
    switch (name) {
      case "computer_screenshot": {
        const wait = lastInputAt + SETTLE_MS - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        const info = await runtime.runPromise(computer.info);
        const target =
          info.displays.find((d) => d.name === args.display) ??
          info.displays.find((d) => d.focused) ??
          info.displays[0];
        if (!target) throw new Error("No display found on the host");
        const scale = Math.min(1, MAX_WIDTH / target.width);
        const frame = await run(
          computer.capture({ display: target.name, intervalMs: 0, scale, quality: 70 }),
        );
        scales.set(frame.display, scale);
        lastDisplay = frame.display;
        const w = Math.round(frame.width * scale);
        const h = Math.round(frame.height * scale);
        return [
          { type: "image", data: frame.data, mimeType: frame.mime },
          {
            type: "text",
            text: `Display ${frame.display}: screenshot is ${w}x${h} px (display is ${frame.width}x${frame.height}). Use screenshot pixel coordinates.`,
          },
        ];
      }
      case "computer_windows": {
        const windows = await run(computer.windows);
        // Report positions in the same space as the last screenshot of that display.
        return ok(
          JSON.stringify(
            windows.map((w) => {
              const s = scales.get(w.display) ?? 1;
              return w.x === undefined || w.y === undefined || !w.width || !w.height
                ? w
                : {
                    ...w,
                    x: Math.round(w.x * s),
                    y: Math.round(w.y * s),
                    width: Math.round(w.width * s),
                    height: Math.round(w.height * s),
                  };
            }),
            null,
            1,
          ),
        );
      }
      case "computer_click": {
        const p = toDisplay(args);
        await run(
          computer.input({
            _tag: "Click",
            ...p,
            button: args.button ?? "left",
            double: Boolean(args.double),
          }),
        );
        return ok(
          `Clicked ${args.button ?? "left"}${args.double ? " (double)" : ""} at ${args.x},${args.y}.`,
        );
      }
      case "computer_move": {
        await run(computer.input({ _tag: "Move", ...toDisplay(args) }));
        return ok(`Moved pointer to ${args.x},${args.y}.`);
      }
      case "computer_scroll": {
        const hasPoint = args.x !== undefined && args.y !== undefined;
        const p = hasPoint ? toDisplay(args) : null;
        await run(
          computer.input({
            _tag: "Scroll",
            dy: Number(args.amount),
            display: p?.display ?? null,
            x: p?.x ?? null,
            y: p?.y ?? null,
          }),
        );
        return ok(`Scrolled ${args.amount}.`);
      }
      case "computer_type":
        await run(computer.input({ _tag: "Type", text: String(args.text) }));
        return ok(`Typed ${String(args.text).length} characters.`);
      case "computer_key":
        await run(computer.input({ _tag: "Key", combo: String(args.combo) }));
        return ok(`Pressed ${args.combo}.`);
      case "computer_focus_window":
        await run(computer.focusWindow(String(args.address)));
        return ok(`Focused ${args.address}.`);
      case "computer_launch":
        await run(computer.launch(String(args.command)));
        return ok(`Launched: ${args.command}`);
      default:
        throw new Error(`Unknown tool ${name}`);
    }
  };

  const send = (msg: Record<string, unknown>) =>
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);

  const handle = async (msg: any) => {
    const { id, method, params } = msg;
    if (id === undefined || id === null) return; // notifications (initialized, cancelled)
    try {
      switch (method) {
        case "initialize": {
          const requested = String(params?.protocolVersion ?? "");
          return send({
            id,
            result: {
              protocolVersion: PROTOCOL_VERSIONS.includes(requested)
                ? requested
                : PROTOCOL_VERSIONS[0],
              capabilities: { tools: {} },
              serverInfo: { name: SERVER_NAME, version: "0.1.0" },
              instructions:
                "Control the host's desktop. Take a screenshot first, act, then take another screenshot to confirm. Prefer computer_windows/computer_focus_window/computer_launch over hunting with clicks.",
            },
          });
        }
        case "ping":
          return send({ id, result: {} });
        case "tools/list":
          return send({
            id,
            result: {
              tools: TOOLS.map(({ name, description, inputSchema, readOnly }) => ({
                name,
                description,
                inputSchema,
                annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly },
              })),
            },
          });
        case "tools/call": {
          try {
            const content = await call(String(params?.name), params?.arguments ?? {});
            return send({ id, result: { content } });
          } catch (e) {
            return send({
              id,
              result: { content: ok(String((e as Error)?.message ?? e)), isError: true },
            });
          }
        }
        default:
          return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
      }
    } catch (e) {
      return send({ id, error: { code: -32603, message: String((e as Error)?.message ?? e) } });
    }
  };

  const lines = NodeReadline.createInterface({ input: process.stdin });
  // Handle requests strictly in order: actions depend on the previous screenshot's scale, and
  // input events must reach the desktop in the order the model issued them.
  let queue = Promise.resolve();
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // ignore malformed input
    }
    queue = queue.then(async () => {
      await handle(msg);
    });
  });
  await new Promise<void>((resolve) => lines.on("close", resolve));
  await queue;
  await runtime.dispose();
};

/** How agents launch this server: same node + entry script as the running gateway, for one bot. */
export const selfCommand = (bot: {
  readonly id: string;
  readonly computerDesktop: "own" | "mine";
}) => ({
  command: process.execPath,
  args: [
    ...process.execArgv.filter((a) => !a.startsWith("--watch")),
    process.argv[1] ?? "",
    "mcp-computer",
    "--bot",
    bot.id,
    "--desktop",
    bot.computerDesktop,
    "--gateway",
    process.env.OPEN_BOT_GATEWAY_URL ?? "",
    "--data-dir",
    process.env.OPEN_BOT_HOME ?? "",
  ],
});
