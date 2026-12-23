import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { describe, expect, it } from "vite-plus/test";

import { bot, world } from "./chatWorld.testkit.ts";
import { Orchestrator } from "./orchestrator.ts";
import { Store } from "./store.ts";

const ID = "5f0c7a52-7a0e-4d0b-9f43-0f8f3b1d2c11";

describe.concurrent("a message sent again with the same id", () => {
  const settled = (threadId: string) =>
    Effect.gen(function* () {
      const store = yield* Store;
      for (let i = 0; i < 200; i++) {
        yield* Effect.sleep("5 millis");
        if ((yield* store.getThread(threadId))?.status === "idle") break;
      }
      const events = (yield* store.eventsAfter(threadId, 0)).map((e) => e.event);
      return events.flatMap((e) => (e._tag === "UserMessage" ? [[e.itemId, e.text]] : []));
    });
  const newChat = Effect.gen(function* () {
    const { id } = yield* (yield* Orchestrator).createBot(bot("claude"));
    return (yield* (yield* Store).createThread(id, "Chat")).id;
  });

  it("arrives once, and another message is its own", async () => {
    const { log, run } = world();
    await run(
      Effect.gen(function* () {
        const { send } = yield* Orchestrator;
        const chat = yield* newChat;
        yield* send(chat, "Book it", [], [], { id: ID });
        yield* send(chat, "Book it", [], [], { id: ID }); // while the bot's at it
        expect(yield* settled(chat)).toEqual([[ID, "Book it"]]);
        yield* send(chat, "Book it", [], [], { id: ID }); // and after
        expect(yield* settled(chat)).toEqual([[ID, "Book it"]]);
        expect(log).toHaveLength(1);

        yield* send(chat, "Book it", [], [], { id: ID.replace("5", "6") });
        yield* send(chat, "Book it", []);
        expect(yield* settled(chat)).toHaveLength(3);
      }),
    );
  });

  it("arrives once when both come in together", async () => {
    const { log, run } = world();
    await run(
      Effect.gen(function* () {
        const { send } = yield* Orchestrator;
        const chat = yield* newChat;
        const file = { name: "a.txt", mimeType: "text/plain", data: "aGk=" };
        const once = send(chat, "Book it", [file], [], { id: ID });
        yield* Effect.all([once, once, once], { concurrency: "unbounded" });
        expect(yield* settled(chat)).toEqual([[ID, "Book it"]]);
        expect(log).toHaveLength(1);
      }),
    );
  });

  it("gets to the bot though the connection it came over is gone", async () => {
    const { log, run } = world();
    await run(
      Effect.gen(function* () {
        const { send } = yield* Orchestrator;
        const chat = yield* newChat;
        const file = { name: "a.txt", mimeType: "text/plain", data: "aGk=" };
        const sending = yield* Effect.forkChild(send(chat, "Book it", [file], [], { id: ID }), {
          startImmediately: true,
        });
        yield* Fiber.interrupt(sending);
        yield* send(chat, "Book it", [file], [], { id: ID });
        expect(yield* settled(chat)).toEqual([[ID, "Book it"]]);
        expect(log).toHaveLength(1);
      }),
    );
  });

  it("can be tried again after it was refused", async () => {
    const { log, run } = world();
    await run(
      Effect.gen(function* () {
        const { send } = yield* Orchestrator;
        const chat = yield* newChat;
        const refused = yield* Effect.flip(send(chat, " ", [], [], { id: ID }));
        expect(refused._tag).toBe("GatewayError");
        yield* send(chat, "Book it", [], [], { id: ID });
        expect(yield* settled(chat)).toEqual([[ID, "Book it"]]);
        expect(log).toHaveLength(1);
      }),
    );
  });
});
