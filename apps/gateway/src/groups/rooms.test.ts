import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { ThreadEventEnvelope } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { afterEach, describe, expect, it } from "vite-plus/test";

import * as Attachments from "../attachments.ts";
import { GatewayConfig } from "../config.ts";
import * as Orchestrator from "../orchestrator.ts";
import type { AgentAdapter, AgentHooks } from "../providers/adapter.ts";
import { ProviderRegistry } from "../providers/registry.ts";
import { Push } from "../push.ts";
import * as Store from "../store.ts";
import * as Vault from "../vault.ts";
import { MAX_BOT_MESSAGES } from "./groupTalk.ts";

/** Group chats through the real orchestrator and store, with scripted bots. */
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

interface Turn {
  readonly bot: string;
  readonly threadId: string;
  readonly text: string;
  readonly hooks: AgentHooks;
  /** Resolves when the turn is stopped. */
  readonly stopped: Promise<void>;
}
/** What a bot says to a turn's text; throwing fails the turn. */
type Script = (turn: Turn) => string | Promise<string>;

const world = (scripts: Record<string, Script>) => {
  const dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-rooms-"));
  dirs.push(dataDir);
  /** Every turn taken, in order. */
  const turns: Turn[] = [];
  /** What each session was told, by bot. */
  const told: Record<string, string> = {};
  let n = 0;
  const adapter: AgentAdapter = {
    kind: "claude",
    label: "Scripted",
    probe: () => Promise.reject(new Error("not probed")),
    start: async ({ bot, threadId, hooks, memoryPreamble }) => {
      told[bot.name] = memoryPreamble;
      let stop = () => {};
      return {
        resumed: false,
        sendTurn: async (text) => {
          const turnId = `t${n++}`;
          let interrupted = false;
          const stopped = new Promise<void>((resolve) => {
            stop = () => {
              interrupted = true;
              resolve();
            };
          });
          const turn = { bot: bot.name, threadId, text, hooks, stopped };
          turns.push(turn);
          hooks.emit({ _tag: "TurnStarted", turnId });
          await new Promise((r) => setTimeout(r, 1));
          try {
            const reply = await (scripts[bot.name] ?? (() => "NO_REPLY"))(turn);
            if (!interrupted)
              hooks.emit({ _tag: "AssistantMessage", itemId: `a${turnId}`, text: reply });
            hooks.emit({
              _tag: "TurnFinished",
              turnId,
              status: interrupted ? "interrupted" : "completed",
              error: null,
            });
          } catch (e) {
            const error = (e as Error).message;
            hooks.emit({ _tag: "TurnFinished", turnId, status: "failed", error });
          }
        },
        interrupt: async () => stop(),
        close: async () => {},
      };
    },
  };
  const layer = Orchestrator.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          ProviderRegistry,
          ProviderRegistry.of({
            adapter: () => adapter,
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
  return { layer, turns, told };
};

const setup = (names: string[]) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.Orchestrator;
    const store = yield* Store.Store;
    const ids: Record<string, string> = {};
    for (const name of names)
      ids[name] = (yield* orchestrator.createBot({
        name,
        avatar: { shape: "fox", color: "white" },
        provider: "claude",
        model: null,
        cwd: NodeOS.tmpdir(),
        instructions: `${name}'s job.`,
        runtimeMode: "full-access",
        computerUse: false,
      })).id;
    const group = yield* orchestrator.createGroup({
      name: "Trip",
      description: "",
      avatar: null,
      memberIds: names.map((name) => ids[name]!),
    });
    const nameOf = (id: string | undefined) => names.find((name) => ids[name] === id) ?? "user";
    /** Waits until nobody's in a turn (and stays that way). */
    const quiet = Effect.gen(function* () {
      for (let still = 0, i = 0; still < 4 && i < 400; i++) {
        yield* Effect.sleep("5 millis");
        const busy = (yield* store.listAllThreads).some((t) => t.status !== "idle");
        still = busy ? 0 : still + 1;
      }
    });
    const log = Effect.sync(() =>
      store.groups.eventsAfter(group.id, 0).map((e: ThreadEventEnvelope) => {
        const { event } = e;
        return `${nameOf(e.botId)} ${"text" in event ? event.text : event._tag}`;
      }),
    );
    const say = (text: string) => orchestrator.send(group.id, text, []).pipe(Effect.andThen(quiet));
    return { orchestrator, store, ids, group, quiet, log, say };
  });

const test = <E>(
  layer: ReturnType<typeof world>["layer"],
  program: Effect.Effect<void, E, Orchestrator.Orchestrator | Store.Store>,
) => Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layer)));

describe("group chats", () => {
  it("everyone answers an open question, then reads the others' answers once", async () => {
    const seen = new Set<string>();
    const once: Script = ({ bot }) => {
      if (seen.has(bot)) return "NO_REPLY";
      seen.add(bot);
      return `${bot} here`;
    };
    const { layer, turns, told } = world({ Alice: once, Bob: once, Cara: once });
    await test(
      layer,
      Effect.gen(function* () {
        const { say, log } = yield* setup(["Alice", "Bob", "Cara"]);
        yield* say("hi all");
        expect((yield* log).toSorted()).toEqual([
          "Alice Alice here",
          "Bob Bob here",
          "Cara Cara here",
          "user hi all",
        ]);
        // One turn to answer and one to read both of the others' answers together.
        expect(turns.map((t) => t.bot).toSorted()).toEqual([
          "Alice",
          "Alice",
          "Bob",
          "Bob",
          "Cara",
          "Cara",
        ]);
        const second = turns.findLast((t) => t.bot === "Alice")!.text;
        expect(second).toContain("Bob (bot):\n> Bob here");
        expect(second).toContain("Cara (bot):\n> Cara here");
        expect(told.Alice).toContain("- Bob: Bob's job.");
      }),
    );
  });

  it("a reaction goes to the bot it's for right away, and nobody else", async () => {
    const { layer, turns } = world({
      Alice: ({ text }) => (/reacted 👍/.test(text) ? "Ordering it" : "Shall we get pasta?"),
      Bob: () => "NO_REPLY",
    });
    await test(
      layer,
      Effect.gen(function* () {
        const { say, log, quiet, orchestrator, store, group } = yield* setup(["Alice", "Bob"]);
        yield* say("pick a dish");
        const events = store.groups.eventsAfter(group.id, 0);
        const pick = events.find((e) => e.event._tag === "AssistantMessage")!.event;
        const before = turns.length;
        yield* orchestrator.react(group.id, "itemId" in pick ? pick.itemId : "", "👍");
        yield* Effect.sleep("1400 millis");
        yield* quiet;
        expect(turns.slice(before).map((t) => t.bot)).toEqual(["Alice"]);
        expect(turns[before]!.text).toContain(
          '(The user reacted 👍 on your message "Shall we get pasta?".',
        );
        expect((yield* log).at(-1)).toBe("Alice Ordering it");
      }),
    );
  });

  it("a mention is for that bot; the others catch up when it's their turn", async () => {
    const { layer, turns } = world({ Alice: () => "Pasta", Bob: () => "12 euros" });
    await test(
      layer,
      Effect.gen(function* () {
        const { say, log } = yield* setup(["Alice", "Bob"]);
        yield* say("@Alice pick a dish");
        expect(turns.map((t) => t.bot)).toEqual(["Alice"]);
        yield* say("@Bob price it");
        expect(yield* log).toEqual([
          "user @Alice pick a dish",
          "Alice Pasta",
          "user @Bob price it",
          "Bob 12 euros",
        ]);
        expect(turns[1]!.text).toContain("Alice (bot):\n> Pasta");
      }),
    );
  });

  it("bots hand over by mentioning each other, but not forever", async () => {
    const { layer } = world({ Alice: () => "@Bob you?", Bob: () => "@Alice no, you?" });
    await test(
      layer,
      Effect.gen(function* () {
        const { say, log } = yield* setup(["Alice", "Bob"]);
        yield* say("@Alice start");
        const lines = yield* log;
        expect(lines.filter((l) => /^(Alice|Bob) @/.test(l))).toHaveLength(MAX_BOT_MESSAGES);
        expect(lines.at(-1)).toContain("so they've paused");
        // Writing again lets them go on.
        yield* say("@Bob once more");
        expect((yield* log).length).toBeGreaterThan(lines.length + 2);
      }),
    );
  });

  it("stopping ends every turn and wakes nobody", async () => {
    const wait: Script = async ({ stopped }) => {
      await stopped;
      return "late";
    };
    const { layer, turns } = world({ Alice: wait, Bob: wait });
    await test(
      layer,
      Effect.gen(function* () {
        const { orchestrator, group, quiet, log } = yield* setup(["Alice", "Bob"]);
        yield* orchestrator.send(group.id, "go", []);
        yield* Effect.sleep("20 millis");
        yield* orchestrator.interrupt(group.id);
        yield* quiet;
        expect(yield* log).toEqual(["user go", "user Stopped."]);
        expect(turns).toHaveLength(2);
      }),
    );
  });

  it("a bot's approval card shows in the group and is answered there", async () => {
    let answer = "";
    const { layer } = world({
      Alice: async ({ hooks }) => {
        answer = await hooks.requestApproval(
          { kind: "command", title: "Run a command", detail: "ls", asks: { command: "ls" } },
          new AbortController().signal,
        );
        return "done";
      },
    });
    await test(
      layer,
      Effect.gen(function* () {
        const { orchestrator, store, group, ids, quiet, log } = yield* setup(["Alice"]);
        yield* orchestrator.send(group.id, "list files", []);
        yield* Effect.sleep("20 millis");
        const card = store.groups
          .eventsAfter(group.id, 0)
          .find((e) => e.event._tag === "ApprovalRequested")!;
        expect(card.botId).toBe(ids.Alice);
        const feed = yield* orchestrator.groups.pipe(Stream.take(1), Stream.runCollect);
        expect([...feed][0]).toMatchObject({
          groups: [{ turns: [{ botId: ids.Alice, phase: "waiting" }] }],
        });
        if (card.event._tag === "ApprovalRequested")
          yield* orchestrator.respondApproval(group.id, card.event.requestId, "allow");
        yield* quiet;
        expect(answer).toBe("allow");
        expect((yield* log).at(-1)).toBe("Alice done");
      }),
    );
  });

  it("a message sent again with the same id arrives once", async () => {
    const { layer, turns } = world({ Alice: () => "Booked." });
    await test(
      layer,
      Effect.gen(function* () {
        const { orchestrator, group, quiet, log } = yield* setup(["Alice"]);
        const once = orchestrator.send(group.id, "Book it", [], [], { id: "from-the-app" });
        yield* Effect.all([once, once], { concurrency: "unbounded" });
        yield* quiet;
        yield* once;
        yield* quiet;
        expect(yield* log).toEqual(["user Book it", "Alice Booked."]);
        expect(turns).toHaveLength(1);
      }),
    );
  });

  it("asks for a secret in the chat the bot is working in, when it's busy in two", async () => {
    const { layer, turns } = world({
      Alice: async ({ stopped }) => {
        await stopped;
        return "";
      },
    });
    await test(
      layer,
      Effect.gen(function* () {
        const { orchestrator, store, group, ids } = yield* setup(["Alice"]);
        yield* orchestrator.send(group.id, "in the group", []);
        yield* Effect.sleep("20 millis");
        const own = yield* orchestrator.createThread(ids.Alice!, null);
        yield* orchestrator.send(own.id, "in its own chat", []);
        yield* Effect.sleep("20 millis");
        const seat = turns[0]!.threadId;
        yield* Effect.forkChild(
          orchestrator.requestSecret(ids.Alice!, seat, { label: "PIN", reason: "", fields: [] }),
        );
        yield* Effect.sleep("20 millis");
        const card = store.groups.eventsAfter(group.id, 0).at(-1)!;
        expect(card).toMatchObject({ botId: ids.Alice, event: { _tag: "SecretRequested" } });
        expect(
          (yield* store.eventsAfter(own.id, 0)).some((e) => e.event._tag === "SecretRequested"),
        ).toBe(false);
        yield* orchestrator.interrupt(group.id);
        yield* orchestrator.interrupt(own.id);
      }),
    );
  });

  it("says when a bot couldn't answer", async () => {
    const { layer } = world({
      Alice: () => {
        throw new Error("Not logged in");
      },
    });
    await test(
      layer,
      Effect.gen(function* () {
        const { log, say } = yield* setup(["Alice"]);
        yield* say("hi");
        expect((yield* log).at(-1)).toBe("Alice Alice couldn't answer: Not logged in");
      }),
    );
  });

  it("members come and go, and a deleted bot leaves; seats stay out of the roster", async () => {
    const { layer, turns } = world({ Alice: () => "hi", Bob: () => "hey" });
    await test(
      layer,
      Effect.gen(function* () {
        const { orchestrator, store, group, ids, log, say } = yield* setup(["Alice", "Bob"]);
        expect(yield* store.listThreads).toEqual([]);
        expect(yield* store.listAllThreads).toHaveLength(2);
        yield* say("@Alice hello");
        const input = { name: "", description: "", avatar: null };
        yield* orchestrator.updateGroup(group.id, { ...input, memberIds: [ids.Alice!] });
        yield* orchestrator.updateGroup(group.id, {
          ...input,
          memberIds: [ids.Alice!, ids.Bob!],
        });
        yield* say("@Bob welcome back");
        // Back with a fresh seat, it reads what it missed.
        expect(turns.at(-1)!.text).toContain("@Alice hello");
        yield* orchestrator.deleteBot(ids.Bob!);
        expect((yield* log).filter((l) => /Member|Renamed/.test(l))).toEqual([
          "user GroupRenamed",
          "user MemberRemoved",
          "user MemberAdded",
          "user MemberRemoved",
        ]);
        expect(store.groups.get(group.id)?.memberIds).toEqual([ids.Alice]);
        yield* orchestrator.deleteGroup(group.id);
        expect(yield* store.listAllThreads).toEqual([]);
      }),
    );
  });

  it("bots make groups and post in them when asked, from their own chats", async () => {
    const { layer, turns } = world({ Alice: () => "NO_REPLY", Bob: () => "On it" });
    await test(
      layer,
      Effect.gen(function* () {
        const { orchestrator, store, group: trip, ids, quiet } = yield* setup(["Alice", "Bob"]);
        const tool = (op: string, args: Record<string, unknown>, threadId: string | null = null) =>
          orchestrator.groupTool(ids.Alice!, threadId, op, args);
        const made = (yield* tool("create", {
          bots: ["bob"],
          name: "Work",
          message: "Bob, let's plan.",
        })) as { id: string; bots: string[] };
        yield* quiet;
        expect(made.bots).toEqual(["Alice", "Bob"]);
        const said = (id: string) =>
          store.groups
            .eventsAfter(id, 0)
            .flatMap((e) => (e.event._tag === "AssistantMessage" ? [e.event.text] : []));
        expect(said(made.id)).toEqual(["Bob, let's plan.", "On it"]);
        // Alice's session there learns what she posted, once there's something to answer.
        yield* orchestrator.send(made.id, "@Alice ok?", []);
        yield* quiet;
        expect(turns.at(-1)!.text).toContain("You posted this here");
        expect(yield* tool("list", {})).toHaveLength(2);

        yield* tool("post", { group: "work", message: "News" });
        yield* quiet;
        expect(said(made.id)).toEqual(["Bob, let's plan.", "On it", "News", "On it"]);
        const seat = store.groups.seat(trip.id, ids.Alice!)!.threadId;
        expect(
          yield* Effect.flip(tool("post", { group: "Trip", message: "hi" }, seat)),
        ).toMatchObject({ message: expect.stringContaining("your reply is posted there") });
        expect(yield* Effect.flip(tool("create", { bots: ["Zed"] }))).toMatchObject({
          message: 'No bot is called "Zed". There are: Alice, Bob.',
        });
        expect(yield* tool("update", { group: "Work", remove: ["Bob"] })).toMatchObject({
          name: "Work",
          bots: ["Alice"],
        });
      }),
    );
  });

  it("refuses an empty group and more than six bots", async () => {
    const { layer } = world({});
    await test(
      layer,
      Effect.gen(function* () {
        const names = ["A", "B", "C", "D", "E", "F"];
        const { orchestrator, group, ids } = yield* setup(names);
        const seventh = yield* orchestrator.createBot({
          name: "G",
          avatar: { shape: "fox", color: "white" },
          provider: "claude",
          model: null,
          cwd: NodeOS.tmpdir(),
          instructions: "",
          runtimeMode: "full-access",
          computerUse: false,
        });
        const set = (memberIds: string[]) =>
          Effect.flip(
            orchestrator.updateGroup(group.id, {
              name: "",
              description: "",
              avatar: null,
              memberIds,
            }),
          );
        expect(yield* set([])).toMatchObject({ message: "Add at least one bot to the group." });
        expect(yield* set([...Object.values(ids), seventh.id])).toMatchObject({
          message: "A group chat can have up to 6 bots.",
        });
      }),
    );
  });
});
