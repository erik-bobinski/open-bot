import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { describe, expect, it } from "vite-plus/test";

import { bot, world } from "./chatWorld.testkit.ts";
import { Orchestrator } from "./orchestrator.ts";
import { Store } from "./store.ts";

/** Between "no bot is busy" and the restart of an update, nothing may start: it would be cut off. */
describe.concurrent("pausing for a restart", () => {
  const newChat = Effect.gen(function* () {
    const { id } = yield* (yield* Orchestrator).createBot(bot("claude"));
    return (yield* (yield* Store).createThread(id, "Chat")).id;
  });
  const messages = (chat: string) =>
    Effect.map(
      Effect.flatMap(Store, (store) => store.eventsAfter(chat, 0)),
      (events) => events.filter(({ event }) => event._tag === "UserMessage"),
    );

  it("turns a message away, whole, and takes it after all when there's no restart", async () => {
    const { log, run } = world();
    await run(
      Effect.gen(function* () {
        const { send, pause, resume, atWork } = yield* Orchestrator;
        const chat = yield* newChat;
        yield* pause;
        const no = yield* Effect.flip(send(chat, "Book it", [], [], { id: "a" }));
        expect(String(no.message)).toContain("restarting for an update");
        expect(yield* messages(chat)).toEqual([]);
        expect(log).toEqual([]);
        expect(yield* atWork).toEqual([]);
        yield* resume;
        yield* send(chat, "Book it", [], [], { id: "a" }); // the same one, sent again
        expect(yield* messages(chat)).toHaveLength(1);
      }),
    );
  });

  it("waits for a message that's already on its way in, so its bot shows as busy", async () => {
    let finish = () => {};
    const { run } = world(undefined, () => new Promise((done) => (finish = done)));
    await run(
      Effect.gen(function* () {
        const { send, pause, atWork } = yield* Orchestrator;
        const store = yield* Store;
        const chat = yield* newChat;
        const file = { name: "a.txt", mimeType: "text/plain", data: "aGk=" };
        const sending = yield* Effect.forkChild(send(chat, "Book it", [file]));
        yield* Effect.yieldNow;
        yield* pause;
        yield* Fiber.join(sending);
        // Right away, before it says so in its chat.
        expect(yield* atWork).toEqual([(yield* store.getThread(chat))!.botId]);
        finish();
      }),
    );
  });

  it("sees a group as at work from the first bot to the last", async () => {
    // Two bots that answer the user, then each other.
    const { run } = world(undefined, async ({ text }) => {
      await new Promise((done) => setTimeout(done, 20));
      return text.includes("Go") ? "@Second your turn" : "Done.";
    });
    await run(
      Effect.gen(function* () {
        const { createBot, createGroup, send, atWork } = yield* Orchestrator;
        const first = yield* createBot({ ...bot("claude"), name: "First" });
        const second = yield* createBot({ ...bot("claude"), name: "Second" });
        const group = yield* createGroup({
          name: "Team",
          description: "",
          avatar: null,
          memberIds: [first.id, second.id],
        });
        const store = yield* Store;
        const answers = () =>
          store.groups
            .eventsAfter(group.id, 0)
            .filter(({ event }) => event._tag === "AssistantMessage").length;
        yield* send(group.id, "@First Go", []);
        // From the moment it's sent until the second one has answered, never a moment without work.
        // Looking all the time: what's between two turns is over in less than a millisecond.
        const idle: number[] = [];
        for (const end = Date.now() + 5000; Date.now() < end && answers() < 2;) {
          if ((yield* atWork).length === 0 && answers() < 2) idle.push(answers());
          yield* Effect.yieldNow;
        }
        expect(idle).toEqual([]);
        expect(answers()).toBeGreaterThanOrEqual(2);
        for (let i = 0; i < 400 && (yield* atWork).length; i++) yield* Effect.sleep("5 millis");
        expect(yield* atWork).toEqual([]);
      }),
    );
  });
});
