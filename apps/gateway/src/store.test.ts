import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { ThreadEvent } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { GatewayConfig } from "./config.ts";
import { layer as storeLayer, Store } from "./store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const withStore = <A>(f: (store: typeof Store.Service) => Effect.Effect<A>) => {
  const dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-store-"));
  dirs.push(dataDir);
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
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* f(yield* Store);
    }).pipe(Effect.provide(storeLayer.pipe(Layer.provide(config)))),
  );
};

/** `turns` turns of: user message, turn start, `tools` tool calls, reply, turn end. */
const fill = (store: typeof Store.Service, threadId: string, turns: number, tools: number) =>
  Effect.gen(function* () {
    for (let t = 0; t < turns; t++) {
      const events: ThreadEvent[] = [
        { _tag: "UserMessage", itemId: `u${t}`, text: "go" },
        { _tag: "TurnStarted", turnId: `t${t}` },
        ...Array.from({ length: tools }, (_, i): ThreadEvent => ({
          _tag: "ToolCall",
          itemId: `c${t}.${i}`,
          kind: "command",
          title: "Bash",
          input: "ls",
          status: "completed",
          output: null,
        })),
        { _tag: "AssistantMessage", itemId: `a${t}`, text: "done" },
        { _tag: "TurnFinished", turnId: `t${t}`, status: "completed", error: null },
      ];
      for (const event of events) yield* store.appendEvent(threadId, event);
    }
  });

const newThread = (store: typeof Store.Service) =>
  Effect.gen(function* () {
    const bot = yield* store.createBot({
      name: "b",
      avatar: { shape: "fox", color: "orange" },
      provider: "claude",
      model: null,
      cwd: "/",
      instructions: "",
      runtimeMode: "full-access",
      computerUse: false,
      reasoningEffort: null,
    });
    return (yield* store.createThread(bot.id, "t")).id;
  });

describe("history pages", () => {
  it("start at a user message and cover the thread without gaps or overlap", async () => {
    const pages = await withStore((store) =>
      Effect.gen(function* () {
        const id = yield* newThread(store);
        yield* fill(store, id, 40, 6); // 40 turns × 10 events
        let before = (yield* store.lastSeq(id)) + 1;
        const out: Array<{ first: number; tags: string[] }> = [];
        while (before > 1) {
          const first = yield* store.pageStart(id, before, 75);
          const events = yield* store.eventsBetween(id, first, before);
          out.push({ first, tags: events.map((e) => e.event._tag) });
          before = first;
        }
        return out;
      }),
    );
    expect(pages.length).toBeGreaterThan(3);
    for (const page of pages) expect(page.tags[0]).toBe("UserMessage");
    expect(pages.at(-1)?.first).toBe(1);
    expect(pages.reduce((n, p) => n + p.tags.length, 0)).toBe(400);
  });

  it("starts at the beginning when the thread is shorter than a page", async () => {
    const first = await withStore((store) =>
      Effect.gen(function* () {
        const id = yield* newThread(store);
        yield* fill(store, id, 2, 3);
        return yield* store.pageStart(id, (yield* store.lastSeq(id)) + 1, 300);
      }),
    );
    expect(first).toBe(1);
  });

  it("keeps a long running turn whole", async () => {
    const first = await withStore((store) =>
      Effect.gen(function* () {
        const id = yield* newThread(store);
        yield* fill(store, id, 3, 2); // 3 turns × 6 events: seqs 1–18
        yield* store.appendEvent(id, { _tag: "UserMessage", itemId: "u", text: "big job" }); // 19
        yield* store.appendEvent(id, { _tag: "TurnStarted", turnId: "big" }); // 20
        for (let i = 0; i < 50; i++)
          yield* store.appendEvent(id, {
            _tag: "ToolCall",
            itemId: `big${i}`,
            kind: "command",
            title: "Bash",
            input: "ls",
            status: "running",
            output: null,
          });
        return yield* store.pageStart(id, (yield* store.lastSeq(id)) + 1, 20);
      }),
    );
    expect(first).toBe(19);
  });
});

describe("citations", () => {
  it("quote each cited bit with its comment, before the message", async () => {
    const { withCitations } = await import("./orchestrator.ts");
    expect(withCitations("thanks", [])).toBe("thanks");
    expect(
      withCitations("Also, ship it.", [
        { itemId: "a", text: "Use pnpm.\nNot npm.", comment: "why?" },
        { itemId: "b", text: "Port 4773", comment: "" },
      ]),
    ).toBe(
      "About these parts of your earlier replies:\n\n> Use pnpm.\n> Not npm.\n\nwhy?\n\n> Port 4773\n\nAlso, ship it.",
    );
  });

  it("keeps push tokens on paired devices only, and drops them with the device", async () => {
    const result = await withStore((store) =>
      Effect.gen(function* () {
        const phone = yield* store.createDevice("iPhone 17", "hash-phone");
        const owner = yield* store.setDevicePushToken("not-a-device", {
          token: "aa",
          environment: null,
          muted: [],
        });
        const saved = yield* store.setDevicePushToken("hash-phone", {
          token: "aa",
          environment: null,
          muted: [],
        });
        const before = yield* store.listPushTargets;
        yield* store.setPushEnvironment("aa", "sandbox");
        const learned = yield* store.listPushTargets;
        // Re-paired: the same phone under a new device keeps one registration.
        yield* store.createDevice("iPhone 17", "hash-phone-2");
        yield* store.setDevicePushToken("hash-phone-2", {
          token: "aa",
          environment: null,
          muted: [],
        });
        const repaired = yield* store.listPushTargets;
        yield* store.dropPushToken("aa");
        const dropped = yield* store.listPushTargets;
        yield* store.setDevicePushToken("hash-phone", {
          token: "bb",
          environment: "production",
          muted: [],
        });
        yield* store.deleteDevice(phone.id);
        const revoked = yield* store.listPushTargets;
        return { owner, saved, before, learned, repaired, dropped, revoked, phone };
      }),
    );
    expect(result.owner).toBe(false);
    expect(result.saved).toBe(true);
    expect(result.before).toEqual([
      {
        deviceId: result.phone.id,
        deviceName: "iPhone 17",
        token: "aa",
        environment: null,
        muted: [],
      },
    ]);
    expect(result.learned[0]!.environment).toBe("sandbox");
    expect(result.repaired.map((t) => t.deviceId)).not.toContain(result.phone.id);
    expect(result.repaired).toHaveLength(1);
    expect(result.dropped).toEqual([]);
    expect(result.revoked).toEqual([]);
  });
});
