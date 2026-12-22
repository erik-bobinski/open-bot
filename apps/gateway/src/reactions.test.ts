import type { ThreadEvent } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { bot, chat, world } from "./chatWorld.testkit.ts";
import { Orchestrator, withCitations } from "./orchestrator.ts";
import { Store } from "./store.ts";

describe.concurrent("reactions", () => {
  /** Until the bot has heard (or would have) and is done with it. */
  const heard = Effect.sleep("1600 millis");
  const said = (threadId: string) =>
    Effect.gen(function* () {
      const events = (yield* (yield* Store).eventsAfter(threadId, 0)).map((e) => e.event);
      return events.flatMap((e) => (e._tag === "AssistantMessage" ? [e.text] : []));
    });

  it("reach the bot right away, and it can act on one, or leave it at that", async () => {
    const { log, run } = world(undefined, async ({ text }) => {
      if (/reacted 👍/.test(text)) return "Booked.";
      if (/reacted|took back/.test(text)) return "NO_REPLY";
    });
    await run(
      Effect.gen(function* () {
        const { createBot, react } = yield* Orchestrator;
        const store = yield* Store;
        const { id } = yield* createBot(bot("claude"));
        const thread = yield* store.createThread(id, "Chat");
        const say = yield* chat(thread.id);
        yield* say("One"); // answered by t1
        yield* react(thread.id, "t1", "👎");
        yield* react(thread.id, "t1", "👍"); // changed their mind: only this one counts
        yield* heard;
        expect(log).toHaveLength(2);
        expect(log[1]!.text).toContain(
          `(The user reacted 👍 on your message "claude says t1". That's all`,
        );
        expect(yield* said(thread.id)).toEqual(["claude says t1", "Booked."]);

        yield* react(thread.id, "t2", "❤"); // an app's spelling of it
        yield* heard;
        expect(log[2]!.text).toContain('reacted ❤️ on your message "Booked."');
        yield* react(thread.id, "t2", null);
        yield* heard;
        expect(log[3]!.text).toContain('took back their reaction on your message "Booked."');
        // Nobody sees the bot having nothing to say, and nothing's left unread by it.
        expect(yield* said(thread.id)).toEqual(["claude says t1", "Booked."]);
        expect((yield* store.getThread(thread.id))!.status).toBe("idle");

        yield* react(thread.id, "t1", "🎉");
        yield* react(thread.id, "t1", "👍");
        yield* heard; // back to what it was told, but a tap is a tap
        const turns = log.length;
        yield* react(thread.id, "t2", "🎉");
        yield* react(thread.id, "t2", null); // a slip of the finger
        yield* heard;
        expect(log).toHaveLength(turns);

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
  }, 15_000);

  it("go with a message sent right after, once", async () => {
    const { log, run } = world();
    await run(
      Effect.gen(function* () {
        const { createBot, react } = yield* Orchestrator;
        const store = yield* Store;
        const { id } = yield* createBot(bot("claude"));
        const thread = yield* store.createThread(id, "Chat");
        const say = yield* chat(thread.id);
        yield* say("One");
        yield* react(thread.id, "t1", "👍");
        yield* say("Two");
        yield* heard;
      }),
    );
    expect(log.map((turn) => turn.text)).toEqual([
      "One",
      '(Since your last turn, the user reacted 👍 on your message "claude says t1".)\n\nTwo',
    ]);
  });

  it.each([
    ["join the turn the bot is in", true],
    ["wait for it to end when the agent can't take them", false],
  ])("%s", async (_name, canSteer) => {
    const steered: string[] = [];
    const { log, run } = world(
      undefined,
      async ({ text }) => {
        if (text === "Two") await new Promise((done) => setTimeout(done, 1800));
        if (/didn't write/.test(text)) return "NO_REPLY";
      },
      canSteer ? steered : undefined,
    );
    await run(
      Effect.gen(function* () {
        const { createBot, react, send } = yield* Orchestrator;
        const store = yield* Store;
        const { id } = yield* createBot(bot("claude"));
        const thread = yield* store.createThread(id, "Chat");
        yield* (yield* chat(thread.id))("One");
        yield* send(thread.id, "Two", []);
        yield* react(thread.id, "t1", "👎");
        yield* Effect.sleep("2200 millis");
        expect(yield* said(thread.id)).toEqual(["claude says t1", "claude says t2"]);
      }),
    );
    const told = canSteer ? steered : log.slice(2).map((turn) => turn.text);
    expect(told).toHaveLength(1);
    expect(told[0]).toContain('reacted 👎 on your message "claude says t1"');
    expect(log).toHaveLength(canSteer ? 2 : 3);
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
