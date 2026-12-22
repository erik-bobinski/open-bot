import type { ThreadEvent } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { bot, chat, world } from "./chatWorld.testkit.ts";
import { Orchestrator, withCitations } from "./orchestrator.ts";
import { Store } from "./store.ts";

describe("reactions", () => {
  it("the user's reach the bot with the next message, only the last on each, and once", async () => {
    const { log, run } = world();
    await run(
      Effect.gen(function* () {
        const { createBot, react } = yield* Orchestrator;
        const store = yield* Store;
        const { id } = yield* createBot(bot("claude"));
        const thread = yield* store.createThread(id, "Chat");
        const say = yield* chat(thread.id);
        yield* say("One"); // answered by t1
        yield* say("Two"); // and t2
        const unread = (yield* store.getThread(thread.id))!.lastVisibleSeq;
        yield* react(thread.id, "t1", "👎");
        yield* react(thread.id, "t1", "❤"); // changed their mind, and an app's spelling of it
        yield* react(thread.id, "t2", "🎉");
        yield* react(thread.id, "t2", null); // took it back
        const after = (yield* store.getThread(thread.id))!;
        expect([after.status, after.lastVisibleSeq]).toEqual(["idle", unread]);
        expect(log).toHaveLength(2); // no turn for it
        yield* say("Three");
        yield* say("Four");

        const refused = (itemId: string, emoji: string) =>
          react(thread.id, itemId, emoji).pipe(
            Effect.flip,
            Effect.map((e) => e._tag),
          );
        expect(yield* refused("t1", "🍕")).toBe("GatewayError");
        expect(yield* refused("nope", "👍")).toBe("NotFoundError");
        const mine = (yield* store.latestFromUser(thread.id, ""))!.itemId;
        expect(yield* refused(mine, "👍")).toBe("NotFoundError"); // your own message
      }),
    );
    expect(log[2]!.text).toBe(
      '(Since your last turn, the user reacted: ❤️ on your message "claude says t1".)\n\nThree',
    );
    expect(log[3]!.text).toBe("Four");
  });

  it("a bot's go on the user's latest message, or the one it names", async () => {
    const reacted: string[] = [];
    const { run } = world(undefined, async ({ text, threadId, botId, react }) => {
      if (text === "Thanks!") reacted.push(await react(botId, threadId, "❤️", ""));
      if (text === "Never mind")
        reacted.push(
          await react(botId, threadId, "👀", "100%"),
          await react(botId, threadId, "👍", "nothing like it"),
        );
    });
    await run(
      Effect.gen(function* () {
        const { createBot } = yield* Orchestrator;
        const store = yield* Store;
        const { id } = yield* createBot(bot("claude"));
        const thread = yield* store.createThread(id, "Chat");
        const say = yield* chat(thread.id);
        yield* say("Is it 100% done?");
        yield* say("Thanks!");
        yield* say("Never mind");
        const events = (yield* store.eventsAfter(thread.id, 0)).map((e) => e.event);
        const itemOf = (text: string) =>
          events.find((e) => e._tag === "UserMessage" && e.text === text) as { itemId: string };
        const on = (e: ThreadEvent) => (e._tag === "Reacted" ? [[e.itemId, e.emoji, e.bot]] : []);
        expect(events.flatMap(on)).toEqual([
          [itemOf("Thanks!").itemId, "❤️", true],
          [itemOf("Is it 100% done?").itemId, "👀", true],
        ]);
      }),
    );
    expect(reacted.slice(0, 2)).toEqual(["Thanks!", "Is it 100% done?"]);
    expect(reacted[2]).toMatch(/No message of theirs/);
  });
});

describe("replying to a message", () => {
  it("tells the bot which one, then what was said", () => {
    const whole = { itemId: "a", text: "Shall I book it?\nIt's $40.", comment: "", whole: true };
    expect(withCitations("Yes", [whole])).toBe(
      "In reply to your message that starts:\n\n> Shall I book it?\n> It's $40.\n\nYes",
    );
    const part = { itemId: "b", text: "$40", comment: "too much" };
    expect(withCitations("Hm", [part, whole])).toMatch(
      /^In reply to your message[\s\S]+About this part of your earlier reply:\n\n> \$40\n\ntoo much\n\nHm$/,
    );
  });
});
