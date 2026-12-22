/**
 * Read-only check of the remote-control surface: display info, one screen frame, and a
 * throwaway PTY. Does NOT inject any input into the desktop.
 *
 *   node apps/gateway/scripts/smoke-computer.ts <baseUrl> <token> [frame.jpg]
 */
import * as NodeFS from "node:fs";

import { GatewayRpcs, PROTOCOL_VERSION } from "@open-bot/contracts";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

const [baseUrl = "http://127.0.0.1:4773", token = "", framePath] = process.argv.slice(2);
const wsUrl = `${baseUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}&v=${PROTOCOL_VERSION}`;

const program = Effect.gen(function* () {
  const client = yield* RpcClient.make(GatewayRpcs);
  const info = yield* client["computer.getInfo"]();
  console.log("computer:", JSON.stringify(info));

  const frame = yield* client["computer.screen"]({
    display: null,
    intervalMs: 500,
    scale: 0.5,
    quality: 60,
  }).pipe(Stream.runHead);
  if (frame._tag === "Some") {
    console.log(
      `frame: ${frame.value.display} ${frame.value.width}x${frame.value.height} ${frame.value.data.length} b64 chars`,
    );
    if (framePath) NodeFS.writeFileSync(framePath, Buffer.from(frame.value.data, "base64"));
  }

  let out = "";
  yield* client["terminal.start"]({ cols: 80, rows: 24, cwd: "/tmp" }).pipe(
    Stream.tap((ev) =>
      ev._tag === "Started"
        ? client["terminal.write"]({ terminalId: ev.terminalId, data: "echo pty-$((6*7)); exit\r" })
        : Effect.sync(() => {
            if (ev._tag === "Output") out += ev.data;
            else console.log(`terminal exited ${ev.exitCode}`);
          }),
    ),
    Stream.runDrain,
    Effect.timeout("15 seconds"),
  );
  console.log("terminal saw pty-42:", out.includes("pty-42"));
}).pipe(
  Effect.provide(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(Socket.layerWebSocket(wsUrl)),
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
      Layer.provide(RpcSerialization.layerJson),
    ),
  ),
  Effect.scoped,
);

NodeRuntime.runMain(program);
