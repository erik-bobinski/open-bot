import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { CRON_SILENT } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { afterEach, describe, expect, it } from "vite-plus/test";

import * as Attachments from "./attachments.ts";
import { GatewayConfig } from "./config.ts";
import * as Orchestrator from "./orchestrator.ts";
import type { AgentAdapter } from "./providers/adapter.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { Push, type PushMessage } from "./push.ts";
import * as Store from "./store.ts";
import * as Vault from "./vault.ts";

/**
 * Cron runs end to end through the orchestrator, with a scripted agent instead of a real one and
 * a recording Push: the acceptance case is the Release watch.
 */
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const scriptedAgent = (replies: Array<string | Error>): AgentAdapter => ({
  kind: "claude",
  label: "Scripted",
  probe: async () => ({
    kind: "claude",
    label: "Scripted",
    installed: true,
    version: null,
    authenticated: true,
    detail: "",
    models: [],
  }),
  start: async ({ hooks }) => {
    let n = 0;
    return {
      resumed: false,
      sendTurn: async () => {
        const turnId = `t${n++}`;
        const reply = replies.shift() ?? CRON_SILENT;
        hooks.emit({ _tag: "TurnStarted", turnId });
        if (reply instanceof Error) {
          hooks.emit({ _tag: "TurnFinished", turnId, status: "failed", error: reply.message });
          return;
        }
        hooks.emit({ _tag: "AssistantMessage", itemId: `a${turnId}`, text: reply });
        hooks.emit({ _tag: "TurnFinished", turnId, status: "completed", error: null });
      },
      interrupt: async () => {},
      close: async () => {},
    };
  },
});

const run = (
  replies: Array<string | Error>,
  push: { configured: boolean } = { configured: true },
) => {
  const dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-cronpush-"));
  dirs.push(dataDir);
  const sent: PushMessage[] = [];
  const config = Layer.succeed(GatewayConfig, {
    host: "127.0.0.1",
    port: 0,
    dataDir,
    dbPath: NodePath.join(dataDir, "gateway.sqlite"),
    token: Redacted.make("t"),
    webDistDir: null,
    defaultCwd: dataDir,
    allowedOrigins: [],
  });
  const adapter = scriptedAgent(replies);
  const registry = Layer.succeed(
    ProviderRegistry,
    ProviderRegistry.of({
      adapter: () => adapter,
      statuses: () => Effect.succeed([]),
      usage: Effect.succeed([]),
    }),
  );
  const pushLayer = Layer.succeed(
    Push,
    Push.of({
      status: { configured: push.configured, detail: null },
      notify: (m) => Effect.sync(() => void sent.push(m)),
    }),
  );
  const layer = Orchestrator.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(registry, pushLayer)),
    Layer.provideMerge(Attachments.layer),
    Layer.provideMerge(Vault.layer),
    Layer.provideMerge(Store.layer),
    Layer.provide(config),
  );
  return { sent, layer };
};

const settle = Effect.promise(() => new Promise((r) => setTimeout(r, 50)));

const scenario = (count: number) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.Orchestrator;
    const store = yield* Store.Store;
    const bot = yield* orchestrator.createBot({
      name: "Personal",
      avatar: { shape: "fox", color: "white" },
      provider: "claude",
      model: null,
      cwd: NodeOS.tmpdir(),
      instructions: "",
      runtimeMode: "full-access",
      computerUse: false,
    });
    const cron = (yield* orchestrator.cronTool(bot.id, "create", {
      name: "Release watch",
      schedule: "0 */4 * * *",
      when: "Every 4 hours",
      timezone: "Europe/London",
      instruction: "Watch for new releases. With nothing new respond exactly NOTHING_TO_REPORT.",
    })) as { id: string };
    for (let i = 0; i < count; i++) {
      yield* orchestrator.testCron(cron.id);
      yield* settle;
    }
    const thread = (yield* store.listThreads).find((t) => t.botId === bot.id)!;
    const runs = yield* store.listCronRuns(cron.id);
    return { thread, runs };
  });

describe("cron push notifications", () => {
  it("stays quiet when the run has nothing to report", async () => {
    const { sent, layer } = run([CRON_SILENT, `  ${CRON_SILENT}\n`]);
    const { thread, runs } = await Effect.runPromise(scenario(2).pipe(Effect.provide(layer)));
    expect(sent).toEqual([]);
    expect(runs.map((r) => r.summary)).toEqual(["Nothing to report.", "Nothing to report."]);
    expect(thread.lastVisibleSeq).toBe(0);
  });

  it("pushes a run's news to paired phones, opening its chat", async () => {
    const news =
      "**Example 2.0** is out with a [maintainer release](https://example.com/r) (2026-12-02).";
    const { sent, layer } = run([CRON_SILENT, news]);
    const { thread } = await Effect.runPromise(scenario(2).pipe(Effect.provide(layer)));
    expect(sent).toEqual([
      {
        botId: thread.botId,
        threadId: thread.id,
        title: "Personal",
        subtitle: "Cron · Release watch",
        body: "Example 2.0 is out with a maintainer release (2026-12-02).",
        collapseId: `${thread.id}:${thread.lastVisibleSeq}`,
      },
    ]);
    expect(thread.lastVisibleSeq).toBe(thread.lastSeq);
  });

  it("pushes a failed run", async () => {
    const { sent, layer } = run([new Error("rate limited")]);
    await Effect.runPromise(scenario(1).pipe(Effect.provide(layer)));
    expect(sent.map((m) => m.body)).toEqual(["The cron run failed: rate limited"]);
  });

  it("says in the list why it failed, until the bot says something again", async () => {
    const failed = run(["All quiet.", new Error("You've hit your usage limit.")]);
    const { thread } = await Effect.runPromise(scenario(2).pipe(Effect.provide(failed.layer)));
    expect(thread).toMatchObject({
      status: "error",
      lastMessagePreview: "You've hit your usage limit.",
    });
    const after = run([new Error("You've hit your usage limit."), "Back again."]);
    const later = await Effect.runPromise(scenario(2).pipe(Effect.provide(after.layer)));
    expect(later.thread).toMatchObject({ status: "idle", lastMessagePreview: "Back again." });
  });

  it("doesn't try when push isn't set up on the gateway", async () => {
    const { sent, layer } = run(["News!"], { configured: false });
    await Effect.runPromise(scenario(1).pipe(Effect.provide(layer)));
    expect(sent).toEqual([]);
  });
});
