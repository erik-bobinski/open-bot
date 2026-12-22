/**
 * Memory smoke test against a gateway. Phase "teach": tell a Claude bot some facts. Phase
 * "recall": (after a gateway restart) ask the same bot and a fresh Codex bot what they know.
 *   node apps/gateway/scripts/smoke-memory.ts <baseUrl> <token> teach|recall
 */
import { GatewayRpcs, PROTOCOL_VERSION } from "@open-bot/contracts";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

const [baseUrl = "", token = "", phase = "teach"] = process.argv.slice(2);
const wsUrl = `${baseUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}&v=${PROTOCOL_VERSION}`;

const program = Effect.gen(function* () {
  const client = yield* RpcClient.make(GatewayRpcs);
  const snapshot = yield* client["activity.subscribe"]().pipe(Stream.runHead);
  const state =
    snapshot._tag === "Some" && snapshot.value._tag === "Snapshot" ? snapshot.value : null;

  const ask = (threadId: string, text: string) =>
    Effect.gen(function* () {
      const startSeq = state?.threads.find((t) => t.id === threadId)?.lastSeq ?? 0;
      yield* client["threads.send"]({ threadId, text });
      yield* client["threads.subscribe"]({ threadId, afterSeq: startSeq }).pipe(
        Stream.tap((item) =>
          Effect.sync(() => {
            if (item._tag !== "Event") return;
            const e = item.envelope.event;
            if (e._tag === "ToolCall" && e.status !== "running")
              console.log(
                `  tool ${e.title} ${e.input.replace(/\s+/g, " ").slice(0, 120)}${e.output ? " → " + e.output.replace(/\s+/g, " ").slice(0, 100) : ""}`,
              );
            if (e._tag === "AssistantMessage")
              console.log("  reply:", e.text.replace(/\n/g, " | ").slice(0, 300));
            if (e._tag === "ApprovalRequested")
              console.log("  !! approval requested (memory should never ask):", e.title);
            if (e._tag === "TurnFinished") console.log("  finished:", e.status, e.error ?? "");
          }),
        ),
        Stream.takeUntil((i) => i._tag === "Event" && i.envelope.event._tag === "TurnFinished"),
        Stream.runDrain,
        Effect.timeout("180 seconds"),
      );
    });

  const botInput = (name: string, provider: "claude" | "codex", model: string | null) => ({
    name,
    avatar: { shape: "frog" as const, color: "green" as const },
    provider,
    model,
    cwd: "/tmp",
    instructions: "",
    runtimeMode: "approval-required" as const,
    computerUse: false,
  });

  if (phase === "teach") {
    const bot = yield* client["bots.create"]({
      input: botInput("mem-claude", "claude", "claude-haiku-5-5"),
    });
    const thread = yield* client["threads.create"]({ botId: bot.id, title: null });
    console.log("── teach (claude haiku) ──");
    yield* ask(
      thread.id,
      "Hi! I'm Alex, I live in Lisbon. For anything we do together, I always want answers as short bullet points. Got it?",
    );
  } else {
    const claudeBot = state?.bots.find((b) => b.name === "mem-claude");
    const claudeThread = state?.threads.find((t) => t.botId === claudeBot?.id);
    if (!claudeBot || !claudeThread) throw new Error("run teach first");
    console.log("── recall: same Claude bot after a gateway restart ──");
    yield* ask(
      claudeThread.id,
      "Quick check without looking anything up in this chat: what's my name, my time zone, and how do I like answers formatted?",
    );
    const codexBot = yield* client["bots.create"]({ input: botInput("mem-codex", "codex", null) });
    const codexThread = yield* client["threads.create"]({ botId: codexBot.id, title: null });
    console.log("── recall: brand-new Codex bot (shared facts only) ──");
    yield* ask(codexThread.id, "Do you know my name and time zone? Answer in one line.");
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
