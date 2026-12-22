/**
 * Seeds three starter bots (Codex, Claude, and a computer-use Claude) on a gateway, and optionally runs one short prompt.
 *   node apps/gateway/scripts/seed.ts <baseUrl> <token> [--chat]
 */
import { GatewayRpcs, PROTOCOL_VERSION } from "@open-bot/contracts";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

const args = process.argv.slice(2);
const chat = args.includes("--chat");
const [baseUrl = "http://127.0.0.1:4773", token = ""] = args.filter((a) => !a.startsWith("--"));
const wsUrl = `${baseUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}&v=${PROTOCOL_VERSION}`;

const program = Effect.gen(function* () {
  const client = yield* RpcClient.make(GatewayRpcs);
  const info = yield* client["server.getInfo"]();
  const codex = yield* client["bots.create"]({
    input: {
      name: "Cody",
      avatar: { shape: "fox", color: "white" },
      provider: "codex",
      model: null,
      cwd: info.defaultCwd,
      instructions: "",
      runtimeMode: "approval-required",
      computerUse: false,
    },
  });
  yield* client["bots.create"]({
    input: {
      name: "Clyde",
      avatar: { shape: "owl", color: "orange" },
      provider: "claude",
      model: "sonnet",
      cwd: info.defaultCwd,
      instructions: "",
      runtimeMode: "approval-required",
      computerUse: false,
    },
  });
  yield* client["bots.create"]({
    input: {
      name: "Operator",
      avatar: { shape: "cat", color: "purple" },
      provider: "claude",
      model: null,
      cwd: info.defaultCwd,
      instructions:
        "You operate the desktop of this machine with your open-computer tools. Take a screenshot before acting and after to verify. Ask before anything destructive.",
      runtimeMode: "approval-required",
      computerUse: true,
    },
  });
  if (chat) {
    const thread = yield* client["threads.create"]({ botId: codex.id, title: null });
    yield* client["threads.send"]({
      threadId: thread.id,
      text: "In two short bullet points, what can you help me with on this machine? Don't run any tools.",
    });
    yield* client["threads.subscribe"]({ threadId: thread.id, afterSeq: 0 }).pipe(
      Stream.takeUntil((i) => i._tag === "Event" && i.envelope.event._tag === "TurnFinished"),
      Stream.runDrain,
      Effect.timeout("120 seconds"),
    );
  }
  console.log("seeded");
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
