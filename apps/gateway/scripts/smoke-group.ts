/**
 * End-to-end check of group chats: makes three throwaway bots and a group, says a few things in it
 * (or SMOKE_PROMPTS, separated by |), prints who read, spoke and stayed quiet, then deletes it all.
 *
 *   node apps/gateway/scripts/smoke-group.ts <baseUrl> <token> [codex|claude|antigravity|mix]
 *
 * Spends some tokens (every bot reads each message). SMOKE_KEEP=1 leaves the group in place.
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { GatewayRpcs, type Group, PROTOCOL_VERSION, type ProviderKind } from "@open-bot/contracts";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

const [baseUrl = "http://127.0.0.1:4773", token = "", kind = "codex"] = process.argv.slice(2);
const wsUrl = `${baseUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}&v=${PROTOCOL_VERSION}`;

const ProtocolLive = RpcClient.layerProtocolSocket().pipe(
  Layer.provide(Socket.layerWebSocket(wsUrl)),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
  Layer.provide(RpcSerialization.layerJson),
);

const PROMPTS = (
  process.env.SMOKE_PROMPTS ??
  [
    "Hi both! In one short sentence each: what are you here for?",
    "@Nora smoke what's one good dish with chickpeas? Just the name.",
    "Nora picks a dish with chickpeas, then Max prices it for four people. Nora, start and hand over to Max.",
  ].join("|")
).split("|");

const program = Effect.gen(function* () {
  const client = yield* RpcClient.make(GatewayRpcs);
  const cwd = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-group-"));
  const bot = (name: string, color: "teal" | "orange" | "purple", i: number, what: string) =>
    client["bots.create"]({
      input: {
        name,
        avatar: { shape: "owl", color },
        provider: (kind === "mix" ? (i % 2 ? "claude" : "codex") : kind) as ProviderKind,
        model: null,
        cwd,
        instructions: what,
        runtimeMode: "full-access",
        computerUse: false,
      },
    });
  const nora = yield* bot("Nora smoke", "orange", 0, "You're a cook: recipes and what to eat.");
  const max = yield* bot("Max smoke", "teal", 1, "You keep the budget: prices and totals.");
  const names = new Map([
    [nora.id, "Nora"],
    [max.id, "Max"],
  ]);
  const group = yield* client["groups.create"]({
    input: {
      name: "Dinner smoke",
      description: "Planning dinner.",
      avatar: null,
      memberIds: [nora.id, max.id],
    },
  });
  let current: Group = group;
  let presence = "";
  yield* client["groups.subscribe"]().pipe(
    Stream.runForEach((e) =>
      Effect.sync(() => {
        if (e._tag !== "GroupUpserted" || e.group.id !== group.id) return;
        current = e.group;
        const now = e.group.turns
          .map((t) => `${names.get(t.botId)} ${t.phase}${t.tool ? `(${t.tool.title})` : ""}`)
          .join(", ");
        if (now !== presence) console.log(`      · ${now || "everyone's done"}`);
        presence = now;
      }),
    ),
    Effect.forkChild,
  );
  yield* client["threads.subscribe"]({ threadId: group.id, afterSeq: 0 }).pipe(
    Stream.runForEach((item) =>
      Effect.sync(() => {
        if (item._tag !== "Event") return;
        const { seq, event, botId } = item.envelope;
        const who = botId ? names.get(botId) : "you";
        const text = "text" in event ? event.text : JSON.stringify(event).slice(0, 160);
        console.log(`  ${seq} ${who} ${event._tag}: ${text}`);
      }),
    ),
    Effect.forkChild,
  );
  for (const text of PROMPTS) {
    console.log(`\n> ${text}`);
    yield* client["threads.send"]({ threadId: group.id, text });
    // Quiet for a moment with nobody in a turn: this round is over.
    let still = 0;
    for (let i = 0; i < 600 && still < 4; i++) {
      yield* Effect.sleep("500 millis");
      still = current.turns.length === 0 ? still + 1 : 0;
    }
  }
  if (process.env.SMOKE_KEEP) return console.log("\nkept:", group.id);
  yield* client["groups.delete"]({ groupId: group.id });
  for (const b of [nora, max]) yield* client["bots.delete"]({ botId: b.id });
  NodeFS.rmSync(cwd, { recursive: true, force: true });
}).pipe(Effect.scoped, Effect.provide(ProtocolLive));

NodeRuntime.runMain(program);
