/**
 * Fills a data dir with bots and chats for `pnpm run verify` (see verify.mjs): written straight to
 * the store, so no agent runs and nothing is spent.
 *
 *   node apps/gateway/verify/seed.ts <dataDir>
 */
import * as NodePath from "node:path";

import { type BotInput, cardReply, parseCard, type ThreadEvent } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { GatewayConfig } from "../src/config.ts";
import { layer as storeLayer, Store } from "../src/store.ts";

const dataDir = NodePath.resolve(process.argv[2] ?? "");

const bot = (name: string, avatar: BotInput["avatar"]): BotInput => ({
  name,
  avatar,
  provider: "claude",
  model: null,
  cwd: dataDir,
  instructions: `You're ${name}, a sample bot.`,
  runtimeMode: "approval-required",
  computerUse: false,
  reasoningEffort: null,
});

const LONG =
  "The **quick** brown fox jumps over the lazy dog, then stops to think about what a reply looks like when it runs to a few lines in the chat.";

const TABLE = [
  "| Item | Price | When it's expected to arrive | Where it was seen last |",
  "|---|--:|---|---|",
  "| Batteries | $12.99 | It has been delivered already | Left at the front door |",
  "| Lamp | $249.00 | Today, some time before 8 PM | Out for delivery nearby |",
].join("\n");

const STEPS = ["Ordered", "Shipped", "Out for delivery", "Delivered"];
const CARDS = [
  {
    source: { name: "Example Shop", site: "example.com" },
    title: "Delivered, left at the front door",
    subtitle: "2 × AA batteries, 24 pack",
    detail: "Order 123-456 · arrived 3:38 PM",
    status: { text: "Delivered", tone: "good" },
    progress: { steps: STEPS, current: "Delivered" },
    links: [{ label: "Track package", url: "https://example.com/track" }],
  },
  {
    source: { name: "Example Shop", site: "example.com" },
    title: "Arriving today by 8 PM",
    subtitle: "Desk lamp",
    status: { text: "Today", tone: "neutral" },
    progress: { steps: STEPS, current: "Out for delivery" },
  },
  {
    source: { name: "Builds" },
    title: "The release build failed",
    status: { text: "Failed", tone: "bad" },
    progress: { steps: ["Build", "Test", "Ship"], current: "Test", failed: true },
    items: [
      { title: "Types", detail: "12 s", tone: "good" },
      {
        title: "Unit tests",
        detail: "2 of 181 failed",
        tone: "bad",
        url: "https://example.com/run",
      },
    ],
  },
  {
    source: { name: "Price watch" },
    title: "$249, the lowest in a month",
    trend: [310, 305, 312, 299, 299, 280, 284, 249],
    fields: [
      { label: "Target", value: "$250" },
      { label: "Usual price", value: "$305" },
    ],
    links: [
      { label: "Open", url: "https://example.com/item" },
      { label: "Compare", url: "https://example.com/compare" },
    ],
  },
];

const program = Effect.gen(function* () {
  const store = yield* Store;
  const add = (threadId: string, events: ReadonlyArray<ThreadEvent>) =>
    Effect.forEach(events, (event) => store.appendEvent(threadId, event), { discard: true });

  const alice = yield* store.createBot(bot("Alice", { shape: "frog", color: "green" }));
  const bob = yield* store.createBot(bot("Bob", { shape: "fox", color: "red" }));

  // A chat long enough to scroll under its header.
  const chat = yield* store.createThread(alice.id, "Long chat");
  for (let i = 1; i <= 14; i++)
    yield* add(chat.id, [
      { _tag: "UserMessage", itemId: `u${i}`, text: `Question ${i}` },
      { _tag: "TurnStarted", turnId: `t${i}` },
      { _tag: "AssistantMessage", itemId: `a${i}`, text: `Answer ${i}. ${LONG}` },
      { _tag: "TurnFinished", turnId: `t${i}`, status: "completed", error: null },
    ]);

  const second = yield* store.createThread(bob.id, "Short chat");
  yield* add(second.id, [
    { _tag: "UserMessage", itemId: "u1", text: "Hi" },
    { _tag: "TurnStarted", turnId: "t1" },
    { _tag: "AssistantMessage", itemId: "a1", text: "Hello!" },
    { _tag: "TurnFinished", turnId: "t1", status: "completed", error: null },
  ]);
  // One to react and reply in; the bot has reacted already.
  // Its agent is the stand-in, so it can answer.
  const cody = yield* store.createBot({
    ...bot("Cody", { shape: "owl", color: "orange" }),
    provider: "codex",
  });
  const talk = yield* store.createThread(cody.id, "Talk");
  yield* add(talk.id, [
    { _tag: "UserMessage", itemId: "u1", text: "The lamp arrived, thank you!" },
    { _tag: "TurnStarted", turnId: "t1" },
    { _tag: "Reacted", itemId: "u1", emoji: "🎉", bot: true },
    {
      _tag: "AssistantMessage",
      itemId: "a1",
      text: "Good to hear. The **batteries** come Thursday. Shall I order the *second* lamp?",
    },
    { _tag: "TurnFinished", turnId: "t1", status: "completed", error: null },
  ]);
  // One to watch the bot work in.
  const watch = yield* store.createThread(cody.id, "Watch");
  yield* add(watch.id, [
    { _tag: "UserMessage", itemId: "u1", text: "Hi" },
    { _tag: "TurnStarted", turnId: "t1" },
    { _tag: "AssistantMessage", itemId: "a1", text: "Hello!" },
    { _tag: "TurnFinished", turnId: "t1", status: "completed", error: null },
  ]);
  // One where the connection drops, and one where the bot wants to run things.
  const emptyChat = (title: string) =>
    Effect.gen(function* () {
      const thread = yield* store.createThread(cody.id, title);
      yield* add(thread.id, [
        { _tag: "UserMessage", itemId: "u1", text: "Hi" },
        { _tag: "TurnStarted", turnId: "t1" },
        { _tag: "AssistantMessage", itemId: "a1", text: "Hello!" },
        { _tag: "TurnFinished", turnId: "t1", status: "completed", error: null },
      ]);
      return thread;
    });
  const drops = yield* emptyChat("Drops");
  const rules = yield* emptyChat("Rules");
  // A bot that names others, and says their names' words without meaning them.
  const names = yield* store.createThread(alice.id, "Names");
  yield* add(names.id, [
    { _tag: "UserMessage", itemId: "u1", text: "Who can help with the lamp?" },
    { _tag: "TurnStarted", turnId: "t1" },
    {
      _tag: "AssistantMessage",
      itemId: "a1",
      text: "**Cody** ordered it, and I'd loop in Bob or @Typist.\n\nBob jokes aside, `Bob` is no typist, and I'm Alice. Bob's [notes on Bob](https://example.com) help too.",
    },
    { _tag: "TurnFinished", turnId: "t1", status: "completed", error: null },
  ]);
  // Cards, as show_card leaves them: one that arrived, one on its way, one stuck, and the other parts.
  const cards = yield* store.createThread(bob.id, "Cards");
  yield* add(cards.id, [
    { _tag: "UserMessage", itemId: "u1", text: "Where are my packages?" },
    { _tag: "TurnStarted", turnId: "t1" },
    ...CARDS.map((card, i): ThreadEvent => ({
      _tag: "ToolCall",
      itemId: `card${i}`,
      kind: "mcp",
      title: "mcp__open-memory__show_card",
      input: JSON.stringify(card),
      status: "completed",
      output: cardReply(parseCard(card)),
    })),
    {
      _tag: "AssistantMessage",
      itemId: "a1",
      text: `One is here, the lamp comes today.\n\n${TABLE}`,
    },
    { _tag: "TurnFinished", turnId: "t1", status: "completed", error: null },
  ]);
  // A cron that couldn't run, told twice: that's how Codex does it.
  const failed = yield* store.createThread(cody.id, "Failed");
  const limit = "You've hit your usage limit. Try again at 6:20 PM.";
  yield* add(failed.id, [
    { _tag: "UserMessage", itemId: "u1", text: "Tell me when a parcel moves." },
    { _tag: "TurnStarted", turnId: "t1" },
    { _tag: "AssistantMessage", itemId: "a1", text: "I'll check every evening." },
    { _tag: "TurnFinished", turnId: "t1", status: "completed", error: null },
    {
      _tag: "UserMessage",
      itemId: "u2",
      text: "Check the parcels.",
      cron: { id: "c1", name: "Parcel check" },
    },
    { _tag: "TurnStarted", turnId: "t2" },
    { _tag: "Notice", level: "error", text: limit },
    { _tag: "TurnFinished", turnId: "t2", status: "failed", error: limit },
  ]);
  // Too long to load at once, with one message to look for near its start.
  const history = yield* store.createThread(bob.id, "History");
  for (let i = 1; i <= 400; i++)
    yield* add(history.id, [
      i === 5
        ? { _tag: "UserMessage", itemId: "needle", text: "The needle is in this haystack" }
        : { _tag: "UserMessage", itemId: `u${i}`, text: `Note ${i}` },
      { _tag: "TurnStarted", turnId: `t${i}` },
      { _tag: "AssistantMessage", itemId: `a${i}`, text: `Reply ${i}` },
      { _tag: "TurnFinished", turnId: `t${i}`, status: "completed", error: null },
    ]);
  // A bot with a computer of its own, for typing on it through the app.
  const typist = yield* store.createBot({
    ...bot("Typist", { shape: "robot", color: "blue" }),
    computerUse: true,
    computerDesktop: "own",
  });
  const computer = yield* store.createThread(typist.id, "Computer");
  yield* add(computer.id, [
    { _tag: "UserMessage", itemId: "u1", text: "Hi" },
    { _tag: "TurnStarted", turnId: "t1" },
    { _tag: "AssistantMessage", itemId: "a1", text: "Hello!" },
    { _tag: "TurnFinished", turnId: "t1", status: "completed", error: null },
  ]);
  console.log(
    JSON.stringify({
      long: chat.id,
      short: second.id,
      talk: talk.id,
      watch: watch.id,
      drops: drops.id,
      rules: rules.id,
      cards: cards.id,
      names: names.id,
      computer: computer.id,
      history: history.id,
      failed: failed.id,
    }),
  );
});

const config = Layer.succeed(GatewayConfig, {
  host: "127.0.0.1",
  port: 0,
  dataDir,
  dbPath: NodePath.join(dataDir, "gateway.sqlite"),
  token: Redacted.make("seed"),
  webDistDir: null,
  defaultCwd: dataDir,
  allowedOrigins: [],
});
await Effect.runPromise(
  program.pipe(Effect.provide(storeLayer.pipe(Layer.provide(config))), Effect.scoped),
);
