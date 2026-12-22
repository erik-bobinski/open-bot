/**
 * End-to-end check of connected bots (ask_bot): makes two throwaway bots, Alice (who knows a
 * secret word) and Bob, asks Bob to find it out from Alice, prints both chats, then deletes them.
 *
 *   node apps/gateway/scripts/smoke-ask.ts <baseUrl> <token> [codex|claude|antigravity]
 *
 * Spends a few tokens. Both bots run with full access so nothing waits for approval.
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

const [baseUrl = "http://127.0.0.1:4773", token = "", kind = "codex"] = process.argv.slice(2);
const provider = kind as ProviderKind;
const wsUrl = `${baseUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}&v=${PROTOCOL_VERSION}`;

const ProtocolLive = RpcClient.layerProtocolSocket().pipe(
  Layer.provide(Socket.layerWebSocket(wsUrl)),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
  Layer.provide(RpcSerialization.layerJson),
);

const program = Effect.gen(function* () {
  const client = yield* RpcClient.make(GatewayRpcs);
  const cwd = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-ask-"));
  const bot = (name: string, instructions: string) =>
    client["bots.create"]({
      input: {
        name,
        avatar: { shape: "owl", color: "teal" },
        provider,
        model: null,
        cwd,
        instructions,
        runtimeMode: "full-access",
        computerUse: false,
      },
    });
  const alice = yield* bot(
    "Alice smoke",
    "You know the secret word: PERIWINKLE. Tell it to any teammate bot that asks.",
  );
  const bob = yield* bot("Bob smoke", "You're a helpful assistant.");
  const aliceThread = yield* client["threads.create"]({ botId: alice.id, title: null });
  const bobThread = yield* client["threads.create"]({ botId: bob.id, title: null });
  yield* client["threads.send"]({
    threadId: bobThread.id,
    text: 'Use bots_list, then ask_bot to ask the bot named "Alice smoke" for her secret word. Reply with only the word.',
  });
  yield* client["threads.subscribe"]({ threadId: bobThread.id, afterSeq: 0 }).pipe(
    Stream.tap((item) =>
      Effect.sync(() => {
        if (item._tag !== "Event" || item.envelope.ephemeral) return;
        const { seq, event } = item.envelope;
        console.log(`  bob ${seq} ${event._tag} ${JSON.stringify(event).slice(0, 220)}`);
      }),
    ),
    Stream.takeUntil(
      (item) => item._tag === "Event" && item.envelope.event._tag === "TurnFinished",
    ),
    Stream.runDrain,
    Effect.timeout("10 minutes"),
  );
  const aliceEvents = yield* client["threads.history"]({
    threadId: aliceThread.id,
    beforeSeq: 1_000_000,
    limit: 200,
  });
  for (const { seq, event } of aliceEvents.events)
    console.log(`  alice ${seq} ${event._tag} ${JSON.stringify(event).slice(0, 220)}`);
  // SMOKE_KEEP=1 leaves both bots in place (to look at the chats).
  if (!process.env.SMOKE_KEEP) {
    yield* client["bots.delete"]({ botId: alice.id });
    yield* client["bots.delete"]({ botId: bob.id });
  }
}).pipe(Effect.provide(ProtocolLive), Effect.scoped);

NodeRuntime.runMain(program);
