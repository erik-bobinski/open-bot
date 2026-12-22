/**
 * Attachment smoke test: sends an image + a text file to a throwaway bot per provider and prints
 * the reply.  node apps/gateway/scripts/smoke-attach.ts <baseUrl> <token> <image> <file> [provider:model ...]
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { GatewayRpcs, PROTOCOL_VERSION, type ProviderKind } from "@open-bot/contracts";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

const [baseUrl = "", token = "", image = "", file = "", ...targets] = process.argv.slice(2);
const wsUrl = `${baseUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}&v=${PROTOCOL_VERSION}`;
const upload = (path: string, mimeType: string) => ({
  name: NodePath.basename(path),
  mimeType,
  data: NodeFS.readFileSync(path).toString("base64"),
});

const program = Effect.gen(function* () {
  const client = yield* RpcClient.make(GatewayRpcs);
  const cwd = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-attach-"));
  for (const target of targets.length ? targets : ["claude:claude-haiku-5-5", "codex:"]) {
    const [provider, model] = target.split(":") as [ProviderKind, string];
    console.log(`\n── ${target} ──`);
    const bot = yield* client["bots.create"]({
      input: {
        name: `attach-${provider}`,
        avatar: { shape: "bear", color: "sand" },
        provider,
        model: model || null,
        cwd,
        instructions: "",
        runtimeMode: "approval-required",
        computerUse: false,
      },
    });
    const thread = yield* client["threads.create"]({ botId: bot.id, title: null });
    yield* client["threads.send"]({
      threadId: thread.id,
      text: "Two questions, answer in one short line each: 1) What word and number are written in the image? 2) What is the secret word in the attached text file? Reading the file is fine.",
      attachments: [upload(image, "image/png"), upload(file, "text/plain")],
    });
    yield* client["threads.subscribe"]({ threadId: thread.id, afterSeq: 0 }).pipe(
      Stream.tap((item) =>
        Effect.gen(function* () {
          if (item._tag !== "Event") return;
          const e = item.envelope.event;
          if (e._tag === "UserMessage")
            console.log("  user attachments:", JSON.stringify(e.attachments));
          if (e._tag === "AssistantMessage") console.log("  reply:", e.text.replace(/\n/g, " | "));
          if (e._tag === "ToolCall" && e.status !== "running")
            console.log(`  tool ${e.title}: ${e.input.slice(0, 80)}`);
          if (e._tag === "ApprovalRequested") {
            console.log("  approval:", e.title, "→ allow");
            yield* client["threads.respondApproval"]({
              threadId: thread.id,
              requestId: e.requestId,
              decision: "allow",
            });
          }
          if (e._tag === "TurnFinished") console.log("  finished:", e.status, e.error ?? "");
        }),
      ),
      Stream.takeUntil((i) => i._tag === "Event" && i.envelope.event._tag === "TurnFinished"),
      Stream.runDrain,
      Effect.timeout("180 seconds"),
    );
    const res = yield* Effect.promise(() => {
      return fetch(
        `${baseUrl}/attachments/${thread.id}/none?token=${encodeURIComponent(token)}`,
      ).then((r) => r.status);
    });
    console.log("  unknown attachment id →", res);
    yield* client["bots.delete"]({ botId: bot.id });
  }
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
