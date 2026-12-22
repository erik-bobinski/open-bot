import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { BotInput, ProviderKind } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { afterEach, expect } from "vite-plus/test";

import * as Attachments from "./attachments.ts";
import { GatewayConfig } from "./config.ts";
import * as Orchestrator from "./orchestrator.ts";
import type { AgentAdapter } from "./providers/adapter.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { Push } from "./push.ts";
import * as Store from "./store.ts";
import * as Vault from "./vault.ts";

/** For tests: chats through the real orchestrator and store, with agents that only pretend. */
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});
export const tempDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-switch-"));
  dirs.push(dir);
  return dir;
};

export interface DuringTurn {
  readonly text: string;
  readonly threadId: string;
  readonly botId: string;
  /** What the bot's react tool does; gives back the message it landed on, or why it didn't. */
  readonly react: (bot: string, chat: string, emoji: string, words: string) => Promise<string>;
}

/** Agents as they are: each knows its own sessions, and fails on any other. */
export const world = (
  dataDir = tempDir(),
  /** What an agent does in a turn; its reply, if not the usual. */
  during?: (turn: DuringTurn) => Promise<string | void>,
  /** Agents that take messages mid-turn put them here. */
  steered?: string[],
) => {
  const log: Array<{ agent: ProviderKind; session: string; text: string }> = [];
  const known = new Set<string>();
  const adapter = (kind: ProviderKind): AgentAdapter => ({
    kind,
    label: kind,
    probe: () => Promise.reject(new Error("not probed")),
    start: async ({ bot, threadId, resumeSessionId, hooks }) => {
      if (resumeSessionId && !resumeSessionId.startsWith(kind))
        throw new Error(`No conversation found with session ID: ${resumeSessionId}`);
      const resumed = resumeSessionId !== null && known.has(resumeSessionId);
      const session = resumed ? resumeSessionId! : `${kind}-${known.size + 1}`;
      known.add(session);
      hooks.setProviderSessionId(session);
      return {
        resumed,
        sendTurn: async (text) => {
          log.push({ agent: kind, session, text });
          const turnId = `t${log.length}`;
          hooks.emit({ _tag: "TurnStarted", turnId });
          const said = await during?.({ text, threadId, botId: bot.id, react });
          hooks.emit({
            _tag: "AssistantMessage",
            itemId: turnId,
            text: said ?? `${kind} says ${turnId}`,
          });
          hooks.emit({ _tag: "TurnFinished", turnId, status: "completed", error: null });
        },
        ...(steered
          ? {
              steer: async (text: string) => {
                steered.push(text);
              },
            }
          : {}),
        interrupt: async () => {},
        close: async () => {},
      };
    },
  });
  let orchestrator: Orchestrator.OrchestratorShape | undefined;
  const react: DuringTurn["react"] = (...args) =>
    Effect.runPromise(
      orchestrator!
        .reactAs(...args)
        .pipe(
          Effect.catch((e) => Effect.succeed(String((e as { message?: string }).message ?? e))),
        ),
    );
  const layer = Orchestrator.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          ProviderRegistry,
          ProviderRegistry.of({
            adapter,
            statuses: () => Effect.succeed([]),
            usage: Effect.succeed([]),
          }),
        ),
        Layer.succeed(
          Push,
          Push.of({ status: { configured: false, detail: null }, notify: () => Effect.void }),
        ),
      ),
    ),
    Layer.provideMerge(Attachments.layer),
    Layer.provideMerge(Vault.layer),
    Layer.provideMerge(Store.layer),
    Layer.provide(
      Layer.succeed(GatewayConfig, {
        host: "127.0.0.1",
        port: 0,
        dataDir,
        dbPath: NodePath.join(dataDir, "gateway.sqlite"),
        token: Redacted.make("t"),
        webDistDir: null,
        defaultCwd: dataDir,
        allowedOrigins: [],
      }),
    ),
  );
  const run = <E>(
    program: Effect.Effect<void, E, Orchestrator.Orchestrator | Store.Store>,
  ): Promise<void> =>
    Effect.runPromise(
      Effect.gen(function* () {
        orchestrator = yield* Orchestrator.Orchestrator;
        yield* program;
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
  return { log, known, run, dataDir };
};

export const bot = (provider: ProviderKind): BotInput => ({
  name: "Personal",
  avatar: { shape: "frog", color: "green" },
  provider,
  model: null,
  cwd: NodeOS.tmpdir(),
  instructions: "",
  runtimeMode: "full-access",
  computerUse: false,
});

export const chat = (threadId: string) =>
  Effect.gen(function* () {
    const { send } = yield* Orchestrator.Orchestrator;
    const store = yield* Store.Store;
    return (text: string) =>
      Effect.gen(function* () {
        yield* send(threadId, text, []);
        for (let i = 0; i < 200; i++) {
          yield* Effect.sleep("5 millis");
          if ((yield* store.getThread(threadId))?.status === "idle") break;
        }
        const errors = (yield* store.eventsAfter(threadId, 0)).filter(
          ({ event }) => event._tag === "Notice" && event.level === "error",
        );
        expect(errors).toEqual([]);
      });
  });
