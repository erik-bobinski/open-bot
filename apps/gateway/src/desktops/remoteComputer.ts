import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { GatewayError } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { ComputerShape } from "../computer.ts";

/**
 * The bot's own desktop as seen from its computer-tools helper (mcp-computer): every call goes to
 * the gateway, which runs the desktop (`POST /api/desktops/call`, owner token from the data dir).
 */
export function remoteComputer(botId: string, gateway: string, dataDir: string): ComputerShape {
  const token = () => NodeFS.readFileSync(NodePath.join(dataDir, "token"), "utf8").trim();
  const call = <A>(op: string, arg?: unknown) =>
    Effect.tryPromise({
      try: async () => {
        const res = await fetch(`${gateway}/api/desktops/call`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token()}` },
          body: JSON.stringify({ botId, op, arg }),
          signal: AbortSignal.timeout(60_000),
        });
        const body = (await res.json()) as { value?: A; error?: string };
        if (!res.ok || body.error) throw new Error(body.error ?? `HTTP ${res.status}`);
        return body.value as A;
      },
      catch: (e) => new GatewayError({ message: (e as Error).message ?? String(e) }),
    });
  return {
    sessionEnv: {},
    info: call<any>("info").pipe(
      Effect.orElseSucceed(() => ({
        hostname: "",
        displays: [],
        canCapture: false,
        canControl: false,
        canTerminal: false,
        detail: "the bot's desktop isn't available",
      })),
    ),
    capture: (req) => call("capture", req),
    input: (action) => call<void>("input", action),
    windows: call("windows"),
    focusWindow: (address) => call<void>("focusWindow", address),
    launch: (command) => call<void>("launch", command),
    screen: () => Stream.fail(new GatewayError({ message: "not available from the tools helper" })),
  };
}
