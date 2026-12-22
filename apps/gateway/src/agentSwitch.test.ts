import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { ProviderKind, ThreadEvent } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { catchUp } from "./catchUp.ts";
import { bot, chat, tempDir, world } from "./chatWorld.testkit.ts";
import * as Orchestrator from "./orchestrator.ts";
import { hasClaudeSession } from "./providers/claude.ts";
import * as Store from "./store.ts";

describe("moving a chat to another agent", () => {
  it("carries on: the new one is told what was said, the old one what it missed", async () => {
    const { log, run } = world();
    await run(
      Effect.gen(function* () {
        const { createBot, updateBot } = yield* Orchestrator.Orchestrator;
        const store = yield* Store.Store;
        const { id } = yield* createBot(bot("codex"));
        const thread = yield* store.createThread(id, "Chat");
        const say = yield* chat(thread.id);

        yield* say("My dog is called Biscuit");
        yield* say("Good");
        yield* updateBot(id, bot("claude"));
        yield* say("What's my dog's name?");
        yield* say("Thanks");
        yield* updateBot(id, { ...bot("claude"), model: "another-claude" });
        yield* say("Same agent, other model");
        yield* updateBot(id, bot("codex"));
        yield* say("Back again");
        yield* say("And on");
      }),
    );
    const [first, second, joined, next, model, back, last] = log.map((turn) => turn.text);
    // Nobody missed anything: the message, and nothing else.
    expect([first, second, next, model, last]).toEqual([
      "My dog is called Biscuit",
      "Good",
      "Thanks",
      "Same agent, other model",
      "And on",
    ]);
    expect(joined).toContain("User: My dog is called Biscuit\n\nYou: codex says t1");
    expect(joined).toMatch(/The new message:\n\nWhat's my dog's name\?$/);
    expect(joined!.match(/What's my dog's name/g)).toHaveLength(1);
    // Codex gets its own session back, and only what came after it left.
    expect(log.map((turn) => turn.session)).toEqual([
      "codex-1",
      "codex-1",
      "claude-2",
      "claude-2",
      "claude-2",
      "codex-1",
      "codex-1",
    ]);
    expect(back).toContain("User: What's my dog's name?\n\nYou: claude says t3");
    expect(back).not.toContain("Biscuit");
    expect(back).toMatch(/The new message:\n\nBack again$/);
  });

  it("starts over with the whole chat when the agent's session is gone", async () => {
    const { log, known, run } = world();
    await run(
      Effect.gen(function* () {
        const { createBot, updateBot } = yield* Orchestrator.Orchestrator;
        const store = yield* Store.Store;
        const { id } = yield* createBot(bot("claude"));
        const thread = yield* store.createThread(id, "Chat");
        const say = yield* chat(thread.id);
        yield* say("One");
        known.clear();
        yield* updateBot(id, { ...bot("claude"), instructions: "New" }); // restarts it
        yield* say("Two");
      }),
    );
    expect(log[1]!.text).toContain("User: One\n\nYou: claude says t1");
    expect(log[1]!.text).toMatch(/Two$/);
  });

  it("sorts out chats from when only one session was kept", async () => {
    const dataDir = tempDir();
    const { run, known, log } = world(dataDir);
    const ids: Record<string, string> = {};
    const CODEX = "01a218b8-9e2b-7de1-bc45-08f916e4afde";
    const CLAUDE = "1f3a35c2-1a5e-430e-9c29-d0cce226cfe6";
    await run(
      Effect.gen(function* () {
        const store = yield* Store.Store;
        for (const [name, provider] of [
          ["codex, now on claude", "claude"],
          ["claude, now on codex", "codex"],
          ["claude all along", "claude"],
        ] as const) {
          const { id } = yield* store.createBot(bot(provider));
          ids[name] = (yield* store.createThread(id, "Chat")).id;
          yield* store.appendEvent(ids[name], {
            _tag: "UserMessage",
            itemId: name,
            text: "Before",
          });
        }
      }),
    );
    const db = new DatabaseSync(NodePath.join(dataDir, "gateway.sqlite"));
    db.exec("DROP TABLE agent_sessions");
    const set = db.prepare("UPDATE threads SET provider_session_id = ? WHERE id = ?");
    set.run(CODEX, ids["codex, now on claude"]!);
    set.run(CLAUDE, ids["claude, now on codex"]!);
    set.run(CLAUDE, ids["claude all along"]!);
    db.close();
    known.clear();
    await run(
      Effect.gen(function* () {
        const store = yield* Store.Store;
        const kept = (name: string, provider: ProviderKind) =>
          store.agentSession(ids[name]!, provider).pipe(Effect.map((s) => s?.sessionId ?? null));
        expect(yield* kept("codex, now on claude", "codex")).toBe(CODEX);
        expect(yield* kept("codex, now on claude", "claude")).toBeNull();
        expect(yield* kept("claude, now on codex", "claude")).toBe(CLAUDE);
        expect(yield* kept("claude, now on codex", "codex")).toBeNull();
        expect(yield* kept("claude all along", "claude")).toBe(CLAUDE);
        // The chat that failed with "No conversation found" just carries on.
        yield* (yield* chat(ids["codex, now on claude"]!))("Hello?");
      }),
    );
    expect(log[0]!.text).toContain("User: Before");
  });
});

describe("what an agent is told it missed", () => {
  const user = (text: string, more = {}): ThreadEvent => ({
    _tag: "UserMessage",
    itemId: text,
    text,
    ...more,
  });
  it("is nothing when nobody said anything", () => {
    expect(catchUp([{ _tag: "TurnStarted", turnId: "t" }], true)).toBeNull();
  });
  it("says who spoke, and what was attached", () => {
    const told = catchUp(
      [
        user("Look", {
          attachments: [{ id: "1", name: "cat.png", mimeType: "image/png", size: 1 }],
        }),
        user("Check it", { cron: { id: "c", name: "Morning" } }),
        user("Hi", { fromBot: { id: "b", name: "Scout" } }),
      ],
      true,
    );
    expect(told).toContain("User: Look\n(attached: cat.png)");
    expect(told).toContain('Your cron "Morning": Check it');
    expect(told).toContain("Scout (another bot): Hi");
  });
  it("keeps the end of a long chat", () => {
    const long = Array.from({ length: 100 }, (_, i) => user(`${i} ${"x".repeat(1000)}`));
    const told = catchUp(long, true)!;
    expect(told.length).toBeLessThan(45_000);
    expect(told).toContain("(Earlier messages left out.)");
    expect(told).toContain("User: 99 ");
    expect(told).not.toContain("User: 0 ");
  });
});

describe("Claude's sessions", () => {
  it("are found only from the folder they ran in", () => {
    const config = tempDir();
    const cwd = NodePath.join(config, "my.project");
    NodeFS.mkdirSync(cwd);
    const folder = NodeFS.realpathSync(cwd).replace(/[^a-zA-Z0-9]/g, "-");
    NodeFS.mkdirSync(NodePath.join(config, "projects", folder), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(config, "projects", folder, "abc.jsonl"), "{}\n");
    const before = process.env.OPEN_BOT_CLAUDE_CONFIG_DIR;
    process.env.OPEN_BOT_CLAUDE_CONFIG_DIR = config;
    try {
      expect(hasClaudeSession("abc", cwd)).toBe(true);
      expect(hasClaudeSession("abc", config)).toBe(false);
      expect(hasClaudeSession("nope", cwd)).toBe(false);
    } finally {
      if (before === undefined) delete process.env.OPEN_BOT_CLAUDE_CONFIG_DIR;
      else process.env.OPEN_BOT_CLAUDE_CONFIG_DIR = before;
    }
  });
});
