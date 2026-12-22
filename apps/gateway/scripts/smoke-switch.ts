/**
 * Moves one chat between two real agents and back, and checks each still knows what was said.
 *
 *   node apps/gateway/scripts/smoke-switch.ts <baseUrl> <token> [codex claude]
 *
 * Uses a throwaway bot in a temp dir and deletes it. Spends a few tokens per agent.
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

const [baseUrl = "http://127.0.0.1:4773", token = "", one = "codex", two = "claude"] =
  process.argv.slice(2);
const wsUrl = `${baseUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}&v=${PROTOCOL_VERSION}`;
const ProtocolLive = RpcClient.layerProtocolSocket().pipe(
  Layer.provide(Socket.layerWebSocket(wsUrl)),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
  Layer.provide(RpcSerialization.layerJson),
);

const program = Effect.gen(function* () {
  const client = yield* RpcClient.make(GatewayRpcs);
  const cwd = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-switch-"));
  const input = (provider: string) => ({
    name: "Switch smoke",
    avatar: { shape: "fox" as const, color: "white" as const },
    provider: provider as ProviderKind,
    model: null,
    cwd,
    instructions: "Answer in one short line. Never save anything to memory.",
    runtimeMode: "approval-required" as const,
    computerUse: false,
  });
  const bot = yield* client["bots.create"]({ input: input(one) });
  const thread = yield* client["threads.create"]({ botId: bot.id, title: null });
  /** Sends a message and gives back the reply to it. */
  const ask = (text: string) =>
    Effect.gen(function* () {
      let sent = false;
      let reply = "";
      const watch = client["threads.subscribe"]({ threadId: thread.id, afterSeq: 0 }).pipe(
        Stream.runForEachWhile((item) =>
          Effect.sync(() => {
            if (item._tag !== "Event") return true;
            const { event } = item.envelope;
            if (event._tag === "UserMessage" && event.text === text) sent = true;
            if (!sent) return true;
            if (event._tag === "AssistantMessage") reply = event.text;
            if (event._tag === "Notice" && event.level === "error") reply = `ERROR ${event.text}`;
            if (event._tag === "TurnFinished" && event.error) reply = `ERROR ${event.error}`;
            return event._tag !== "TurnFinished" && !reply.startsWith("ERROR");
          }),
        ),
      );
      yield* client["threads.send"]({ threadId: thread.id, text });
      yield* watch.pipe(Effect.timeout("90 seconds"));
      return reply;
    });
  const check = (who: string, reply: string, word: RegExp) => {
    const ok = word.test(reply);
    if (!ok) process.exitCode = 1;
    console.log(`${ok ? "ok  " : "FAIL"}  ${who}: ${reply.slice(0, 200)}`);
  };
  yield* Effect.gen(function* () {
    check(one, yield* ask("My dog is called Biscuit. Just say hi to him."), /./);
    yield* client["bots.update"]({ botId: bot.id, input: input(two) });
    check(two, yield* ask("What's my dog's name? He's brown, by the way."), /biscuit/i);
    yield* client["bots.update"]({ botId: bot.id, input: input(one) });
    check(`${one} again`, yield* ask("What color is my dog, and what's his name?"), /brown/i);
  }).pipe(Effect.ensuring(client["bots.delete"]({ botId: bot.id }).pipe(Effect.ignore)));
  NodeFS.rmSync(cwd, { recursive: true, force: true });
});

NodeRuntime.runMain(program.pipe(Effect.scoped, Effect.provide(ProtocolLive)));
