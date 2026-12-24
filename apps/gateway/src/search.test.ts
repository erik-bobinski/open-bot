import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { BotInput, ThreadEvent } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { GatewayConfig } from "./config.ts";
import { around } from "./search.ts";
import { layer as storeLayer, Store } from "./store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});
const withStore = <A>(f: (store: typeof Store.Service, cwd: string) => Effect.Effect<A>) => {
  const dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-search-"));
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
      return yield* f(yield* Store, dataDir);
    }).pipe(Effect.provide(storeLayer.pipe(Layer.provide(config))), Effect.scoped),
  );
};
const bot = (name: string, cwd: string): BotInput => ({
  name,
  avatar: { shape: "fox", color: "red" },
  provider: "claude",
  model: null,
  cwd,
  instructions: "",
  runtimeMode: "full-access",
  computerUse: false,
  reasoningEffort: null,
});
const asked = (itemId: string, text: string): ThreadEvent => ({
  _tag: "UserMessage",
  itemId,
  text,
});
const said = (itemId: string, text: string): ThreadEvent => ({
  _tag: "AssistantMessage",
  itemId,
  text,
});
const ran = (title: string): ThreadEvent => ({
  _tag: "ToolCall",
  itemId: `tool-${title}`,
  kind: "mcp",
  title,
  input: "lamp",
  status: "completed",
  output: "lamp",
});
const done: ThreadEvent = { _tag: "TurnFinished", turnId: "t", status: "completed", error: null };

describe("search", () => {
  it("finds messages in every chat, newest first, and says whose they are", async () => {
    const { hits, ids } = await withStore((store, cwd) =>
      Effect.gen(function* () {
        const pip = yield* store.createBot(bot("Pip", cwd));
        const olive = yield* store.createBot(bot("Olive", cwd));
        const first = yield* store.createThread(pip.id, "a");
        const second = yield* store.createThread(olive.id, "b");
        yield* store.appendEvent(first.id, asked("u1", "Did the LAMP arrive?"));
        yield* store.appendEvent(first.id, said("a1", "Your **lamp** is on its way."));
        yield* store.appendEvent(first.id, done);
        yield* store.appendEvent(second.id, {
          _tag: "UserMessage",
          itemId: "u2",
          text: "Which lamp?",
          fromBot: { id: pip.id, name: "Pip" },
        });
        yield* store.appendEvent(second.id, said("a2", "Nothing about it here."));
        yield* store.appendEvent(second.id, done);
        const group = store.groups.create({ name: "Home", description: "", avatar: null });
        store.groups.append(group.id, olive.id, said("a3", "The lamp is plugged in."));
        return {
          hits: yield* store.search("  lamp "),
          ids: {
            pip: pip.id,
            olive: olive.id,
            first: first.id,
            second: second.id,
            group: group.id,
          },
        };
      }),
    );
    expect(hits.map((h) => h.itemId).toSorted()).toEqual(["a1", "a3", "u1", "u2"]);
    const of = (id: string) => hits.find((h) => h.itemId === id)!;
    expect(of("u1")).toMatchObject({ threadId: ids.first, seq: 1, text: "Did the LAMP arrive?" });
    expect(of("u1").botId).toBeUndefined();
    expect(of("a1")).toMatchObject({ botId: ids.pip, text: "Your lamp is on its way." });
    expect(of("u2")).toMatchObject({ threadId: ids.second, botId: ids.pip });
    expect(of("a3")).toMatchObject({ threadId: ids.group, botId: ids.olive });
    expect(hits.map((h) => h.at)).toEqual(hits.map((h) => h.at).toSorted((a, b) => b - a));
  });

  it("wants every word, and takes % and _ as they are", async () => {
    const found = await withStore((store, cwd) =>
      Effect.gen(function* () {
        const pip = yield* store.createBot(bot("Pip", cwd));
        const chat = yield* store.createThread(pip.id, "a");
        yield* store.appendEvent(chat.id, asked("both", "a red lamp"));
        yield* store.appendEvent(chat.id, asked("one", "a blue lamp"));
        yield* store.appendEvent(chat.id, asked("percent", "10% off É"));
        return yield* Effect.forEach(["lamp RED", "%", "_", "é", " "], store.search);
      }),
    );
    expect(found.map((hits) => hits.map((h) => h.itemId))).toEqual([
      ["both"],
      ["percent"],
      [],
      ["percent"],
      [],
    ]);
  });

  it("leaves out what a chat doesn't show as a message", async () => {
    const hits = await withStore((store, cwd) =>
      Effect.gen(function* () {
        const pip = yield* store.createBot(bot("Pip", cwd));
        const chat = yield* store.createThread(pip.id, "a");
        for (const event of [
          asked("u1", "go"),
          said("note", "Looking for the lamp…"),
          ran("Bash"),
          said("card", "The lamp, as a card:"),
          ran("mcp__open-memory__show_card"),
          said("reply", "The lamp comes today."),
          done,
          {
            _tag: "UserMessage",
            itemId: "cron",
            text: "Check the lamp",
            cron: { id: "c", name: "Lamp" },
          } satisfies ThreadEvent,
          said("report", "The lamp is here."),
          done,
          asked("u2", "go"),
          said("live", "The lamp, one moment"),
        ])
          yield* store.appendEvent(chat.id, event);
        return yield* store.search("lamp");
      }),
    );
    expect(hits.map((h) => h.itemId)).toEqual(["report", "reply", "card"]);
  });

  it("shows the part with the words in it, as it reads", () => {
    const long = `${"word ".repeat(40)}the lamp ${"tail ".repeat(60)}`;
    const part = around(long, ["lamp"]);
    expect(part.startsWith("…word ")).toBe(true);
    expect(part.indexOf("lamp")).toBeLessThan(45);
    expect(part.endsWith("…")).toBe(true);
    expect(around("| Item | Price |\n|---|--:|\n| Lamp | $249 |", ["lamp"])).toBe(
      "Item · Price Lamp · $249",
    );
    expect(around("[Shop](https://a.example/lamp)", ["lamp"])).toBe(
      "[Shop](https://a.example/lamp)",
    );
  });
});
