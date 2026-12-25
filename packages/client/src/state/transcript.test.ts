import type { Thread, ThreadEvent, ThreadStreamItem } from "@open-bot/contracts";
import { describe, expect, it } from "vite-plus/test";

import { attentionFor, isUnread, markSeenIn, seedSeen } from "./attention.ts";
import { WITTY } from "./phrases.ts";
import { emptyThreadView, reduceThreadAll } from "./threadReducer.ts";
import {
  shownReactions,
  approvalSentence,
  approvalWarning,
  buildBlocks,
  computerActive,
  friendlyToolTitle,
  isComputerTool,
  rowStatusLine,
  turnErrorText,
  turnStartedAt,
  workingPhrase,
} from "./transcript.ts";

const ev = (seq: number, event: ThreadEvent, ephemeral = false): ThreadStreamItem => ({
  _tag: "Event",
  envelope: { threadId: "t1", seq, at: 1_700_000_000_000 + seq * 1000, ephemeral, event },
});

const tool = (
  seq: number,
  itemId: string,
  title: string,
  status: "running" | "completed" | "failed",
  kind: "command" | "mcp" | "file" = "command",
) => ev(seq, { _tag: "ToolCall", itemId, kind, title, input: "x", status, output: null });

const thread = (over: Partial<Thread> = {}): Thread => ({
  id: "t1",
  botId: "b1",
  title: "",
  status: "idle",
  providerSessionId: null,
  lastMessagePreview: "",
  lastSeq: 0,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

describe("buildBlocks", () => {
  it("shows a bot's reaction on the message, not as a step", () => {
    const blocks = buildBlocks(
      reduceThreadAll(emptyThreadView("t1"), [
        ev(1, { _tag: "UserMessage", itemId: "u1", text: "thanks!" }),
        ev(2, { _tag: "TurnStarted", turnId: "a" }),
        ev(3, { _tag: "AssistantMessage", itemId: "a1", text: "Any time" }),
        tool(4, "r1", "mcp__open-memory__react", "completed", "mcp"),
        ev(5, { _tag: "Reacted", itemId: "u1", emoji: "❤️", bot: true }),
        ev(6, { _tag: "TurnFinished", turnId: "a", status: "completed", error: null }),
      ]),
    );
    expect(blocks.map((b) => b.id)).toEqual(["time:u1", "u1", "a1"]);
    expect(shownReactions({ bot: "❤️", user: "👍", b2: "👍" }, (who) => `${who}!`)).toEqual([
      { emoji: "❤️", by: "bot!", mine: false },
      { emoji: "👍", by: "You, b2!", mine: true },
    ]);
  });

  it("keeps the last reply when the bot goes on by itself, acting on a reaction", () => {
    const view = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "hi" }),
      ev(2, { _tag: "TurnStarted", turnId: "a" }),
      ev(3, { _tag: "AssistantMessage", itemId: "a1", text: "Shall I book it?" }),
      ev(4, { _tag: "TurnFinished", turnId: "a", status: "completed", error: null }),
      ev(5, { _tag: "Reacted", itemId: "a1", emoji: "👍" }),
      ev(6, { _tag: "TurnStarted", turnId: "b" }),
      tool(7, "c1", "Bash", "completed"),
      ev(8, { _tag: "AssistantMessage", itemId: "a2", text: "Booked." }),
      ev(9, { _tag: "TurnFinished", turnId: "b", status: "completed", error: null }),
    ]);
    expect(buildBlocks(view).map((b) => b.id)).toEqual([
      "time:u1",
      "u1",
      "a1",
      "activity:c1",
      "a2",
    ]);
  });

  it("keeps a cron run with nothing to report out of the chat", () => {
    const cron = { id: "c1", name: "Watch" };
    const blocks = buildBlocks(
      reduceThreadAll(emptyThreadView("t1"), [
        ev(1, { _tag: "UserMessage", itemId: "u0", text: "hi" }),
        ev(2, { _tag: "TurnStarted", turnId: "a" }),
        ev(3, { _tag: "AssistantMessage", itemId: "a0", text: "Hello" }),
        ev(4, { _tag: "TurnFinished", turnId: "a", status: "completed", error: null }),
        ev(5, { _tag: "UserMessage", itemId: "u1", text: "check the page", cron }),
        ev(6, { _tag: "TurnStarted", turnId: "b" }),
        tool(7, "c1", "Bash", "completed"),
        ev(8, { _tag: "AssistantMessage", itemId: "a1", text: "NOTHING_TO_REPORT" }),
        ev(9, { _tag: "TurnFinished", turnId: "b", status: "completed", error: null }),
      ]),
    );
    expect(blocks.map((b) => b.id)).toEqual(["time:u0", "u0", "a0"]);
  });

  it("says once why a turn failed, and which cron it was for", () => {
    const why = "You've hit your usage limit.";
    const failed = (cron?: { id: string; name: string }) =>
      buildBlocks(
        reduceThreadAll(emptyThreadView("t1"), [
          ev(1, { _tag: "UserMessage", itemId: "u1", text: "check", ...(cron ? { cron } : {}) }),
          ev(2, { _tag: "TurnStarted", turnId: "t1" }),
          ev(3, { _tag: "Notice", level: "error", text: "Something else" }),
          ev(4, { _tag: "Notice", level: "error", text: why }), // as Codex does
          ev(5, { _tag: "TurnFinished", turnId: "t1", status: "failed", error: why }),
        ]),
      ).flatMap((b) =>
        b.type !== "item"
          ? []
          : b.item.type === "turnError"
            ? turnErrorText(b.item, b.cron)
            : b.item.type === "notice"
              ? b.item.text
              : [],
      );
    expect(failed()).toEqual(["Something else", why]);
    expect(failed({ id: "c1", name: "Watch" })).toEqual([
      "Something else",
      `“Watch” didn’t finish. ${why}`,
    ]);
  });

  it("shows a cron run's report under a caption, without its instruction or steps", () => {
    const cron = { id: "c1", name: "Watch" };
    const blocks = buildBlocks(
      reduceThreadAll(emptyThreadView("t1"), [
        ev(1, { _tag: "UserMessage", itemId: "u1", text: "check the page", cron }),
        ev(2, { _tag: "TurnStarted", turnId: "b" }),
        tool(3, "c1", "Bash", "completed"),
        ev(4, { _tag: "AssistantMessage", itemId: "a1", text: "The title changed!" }),
        ev(5, { _tag: "TurnFinished", turnId: "b", status: "completed", error: null }),
      ]),
    );
    expect(blocks.map((b) => b.type)).toEqual(["cron", "time", "item"]);
    expect(blocks[0]?.type === "cron" && blocks[0].name).toBe("Watch");
  });

  it("folds a turn's tool calls, reasoning and interim text into one activity block", () => {
    const view = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "go" }),
      ev(2, { _tag: "TurnStarted", turnId: "x" }),
      ev(3, { _tag: "AssistantMessage", itemId: "a1", text: "On it" }),
      ev(4, { _tag: "Reasoning", itemId: "r1", text: "hmm" }),
      tool(5, "c1", "Run command", "completed"),
      tool(6, "c2", "Run command", "completed"),
      ev(7, { _tag: "AssistantMessage", itemId: "a2", text: "Done" }),
      ev(8, { _tag: "TurnFinished", turnId: "x", status: "completed", error: null }),
    ]);
    const blocks = buildBlocks(view);
    expect(blocks.map((b) => b.type)).toEqual(["time", "item", "activity", "item"]);
    const activity = blocks.find((b) => b.type === "activity");
    expect(activity?.type === "activity" && activity.steps.map((s) => s.id)).toEqual([
      "a1",
      "r1",
      "c1",
      "c2",
    ]);
    expect(activity?.type === "activity" && activity.live).toBe(false);
    expect(blocks.at(-1)?.id).toBe("a2");
  });

  it("keeps a running turn's text in the fold until the turn ends", () => {
    const start = [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "go" }),
      ev(2, { _tag: "TurnStarted", turnId: "x" }),
      tool(3, "c1", "Run command", "completed"),
      ev(4, { _tag: "AssistantMessage", itemId: "a1", text: "All done" }),
    ];
    const running = buildBlocks(reduceThreadAll(emptyThreadView("t1"), start));
    expect(running.some((b) => b.type === "item" && b.item.type === "assistant")).toBe(false);
    const finished = buildBlocks(
      reduceThreadAll(emptyThreadView("t1"), [
        ...start,
        ev(5, { _tag: "TurnFinished", turnId: "x", status: "completed", error: null }),
      ]),
    );
    expect(finished.at(-1)?.id).toBe("a1");
  });

  it("leaves a plain reply (no tools) as a message", () => {
    const blocks = buildBlocks(
      reduceThreadAll(emptyThreadView("t1"), [
        ev(1, { _tag: "UserMessage", itemId: "u1", text: "hi" }),
        ev(2, { _tag: "TurnStarted", turnId: "x" }),
        ev(3, { _tag: "AssistantMessage", itemId: "a1", text: "Hello" }),
        ev(4, { _tag: "TurnFinished", turnId: "x", status: "completed", error: null }),
      ]),
    );
    expect(blocks.map((b) => b.type)).toEqual(["time", "item", "item"]);
  });

  it("starts a new activity block for each turn and marks only the active turn live", () => {
    const view = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "one" }),
      tool(2, "c1", "Run command", "running"),
      ev(3, { _tag: "UserMessage", itemId: "u2", text: "two" }),
      ev(4, { _tag: "TurnStarted", turnId: "y" }),
      tool(5, "c2", "Run command", "running"),
    ]);
    const activities = buildBlocks(view).filter((b) => b.type === "activity");
    expect(activities).toHaveLength(2);
    expect(activities.map((b) => b.type === "activity" && b.live)).toEqual([false, true]);
  });

  it("adds one compact computer line per turn", () => {
    const view = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "look" }),
      ev(2, { _tag: "TurnStarted", turnId: "z" }),
      tool(3, "k1", "mcp__open-computer__computer_screenshot", "completed", "mcp"),
      tool(4, "k2", "mcp__open-computer__computer_click", "running", "mcp"),
    ]);
    const computer = buildBlocks(view).filter((b) => b.type === "computer");
    expect(computer).toHaveLength(1);
    expect(computer[0]).toMatchObject({ status: "running", count: 2 });
    expect(computerActive(view)).toBe(true);

    const done = reduceThreadAll(view, [
      tool(5, "k2", "mcp__open-computer__computer_click", "completed", "mcp"),
      ev(6, { _tag: "TurnFinished", turnId: "z", status: "completed", error: null }),
    ]);
    expect(buildBlocks(done).find((b) => b.type === "computer")).toMatchObject({
      status: "done",
    });
    expect(computerActive(done)).toBe(false);
  });

  it("stamps the time before the first item and after long gaps", () => {
    const view = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "a" }),
      ev(2, { _tag: "AssistantMessage", itemId: "a1", text: "b" }),
      ev(3000, { _tag: "UserMessage", itemId: "u2", text: "c" }),
    ]);
    expect(buildBlocks(view).map((b) => b.type)).toEqual(["time", "item", "item", "time", "item"]);
  });
});

describe("tool naming", () => {
  it("recognizes computer tools from both providers", () => {
    expect(isComputerTool({ kind: "mcp", title: "mcp__open-computer__computer_click" })).toBe(true);
    expect(isComputerTool({ kind: "mcp", title: "open_computer.computer_type" })).toBe(true);
    expect(isComputerTool({ kind: "mcp", title: "github.search" })).toBe(false);
    expect(isComputerTool({ kind: "command", title: "open_computer.computer_type" })).toBe(false);
  });

  it("makes tool titles readable", () => {
    expect(friendlyToolTitle("mcp__open-computer__computer_click")).toBe("Computer · click");
    expect(friendlyToolTitle("open_computer.computer_list_windows")).toBe(
      "Computer · list windows",
    );
    expect(friendlyToolTitle("github.search_issues")).toBe("github · search issues");
    expect(friendlyToolTitle("Run command")).toBe("Run command");
  });

  it("writes one-sentence approval requests", () => {
    expect(approvalSentence("Cody", "Run a command")).toBe("Cody wants to run a command");
    expect(approvalSentence("Op", "Use mcp__open-computer__computer_click")).toBe(
      "Op wants to use your computer (click)",
    );
    expect(approvalSentence("Op", "Allow open_computer tool")).toBe(
      "Op wants to use your computer",
    );
    expect(approvalSentence("Op", "Allow tool call")).toBe("Op wants to use a tool");
    expect(approvalSentence("Op", "Use Bash")).toBe("Op wants to use Bash");
  });

  it("warns about destructive commands only", () => {
    expect(approvalWarning("$ rm -rf build")).toBe("This can't be undone.");
    expect(approvalWarning("$ git push --force")).toBe("This can't be undone.");
    expect(approvalWarning("$ ls -la")).toBeNull();
  });
});

describe("status phrases", () => {
  it("describes the running tool, else thinks", () => {
    const idle = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "go" }),
      ev(2, { _tag: "TurnStarted", turnId: "x" }),
    ]);
    expect(workingPhrase(idle)).toMatchObject({ text: "Thinking", generic: true });
    const running = reduceThreadAll(idle, [tool(3, "c1", "Run command", "running")]);
    expect(workingPhrase(running)).toMatchObject({ text: "Running a command", generic: false });
    const computer = reduceThreadAll(idle, [
      tool(3, "k1", "open_computer.computer_click", "running", "mcp"),
    ]);
    expect(workingPhrase(computer).text).toBe("Working on your computer");
  });

  it("says it with a wink once it's told which line it's at", () => {
    const thinking = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "go" }),
      ev(2, { _tag: "TurnStarted", turnId: "x" }),
    ]);
    const { text, plain } = workingPhrase(thinking, 0);
    expect(WITTY.thinking).toContain(text);
    expect(plain).toBe("Thinking");
    // The sidebar says what the chat says.
    expect(rowStatusLine(thread({ status: "running" }), thinking, 0).text).toBe(`${text}…`);
    // What needs you is said plainly.
    const secret = reduceThreadAll(thinking, [
      tool(3, "s1", "mcp__open-memory__request_secret", "running", "mcp"),
    ]);
    expect(workingPhrase(secret, 3).text).toBe("Waiting for you");
  });

  it("keeps its line when the turn starts, a moment after the message", () => {
    for (let i = 0; i < 20; i++) {
      const sent = reduceThreadAll(emptyThreadView("t1"), [
        ev(1, { _tag: "UserMessage", itemId: `u${i}`, text: "go" }),
      ]);
      const started = reduceThreadAll(sent, [ev(2, { _tag: "TurnStarted", turnId: `x${i}` })]);
      expect(workingPhrase(started, 0).text).toBe(workingPhrase(sent, 0).text);
    }
  });

  it("counts a turn from the message it answers", () => {
    const first = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "go" }),
      ev(2, { _tag: "TurnStarted", turnId: "x" }),
      tool(3, "c1", "Run command", "running"),
    ]);
    expect(turnStartedAt(first)).toBe(first.items["u1"]?.at);
    expect(turnStartedAt(undefined)).toBe(0);
  });

  it("puts waiting first in the roster line", () => {
    expect(
      rowStatusLine(thread({ status: "waiting", lastMessagePreview: "hi" }), undefined),
    ).toEqual({ text: "Permission required", tone: "attention" });
    expect(
      rowStatusLine(thread({ status: "idle", lastMessagePreview: "hi" }), undefined).text,
    ).toBe("hi");
    expect(rowStatusLine(thread({ status: "running" }), undefined).text).toBe("Thinking…");
    expect(rowStatusLine(undefined, undefined).text).toBe("No messages yet");
  });
});

describe("unread and notifications", () => {
  it("seeds everything as seen on first run and prunes deleted threads later", () => {
    const threads = [thread({ id: "a", lastSeq: 5 }), thread({ id: "b", lastSeq: 2 })];
    expect(seedSeen(null, threads)).toEqual({ a: 5, b: 2 });
    expect(seedSeen({ a: 3, gone: 9 }, threads)).toEqual({ a: 3 });
  });

  it("is unread when the thread moved past what this device saw", () => {
    const seen = { a: 5 };
    expect(isUnread({ id: "a", lastSeq: 5 }, seen)).toBe(false);
    expect(isUnread({ id: "a", lastSeq: 6 }, seen)).toBe(true);
    expect(isUnread({ id: "new", lastSeq: 0 }, seen)).toBe(false);
    expect(isUnread({ id: "new", lastSeq: 3 }, seen)).toBe(true);
    const next = markSeenIn(seen, "a", 6);
    expect(isUnread({ id: "a", lastSeq: 6 }, next)).toBe(false);
    expect(markSeenIn(next, "a", 4)).toBe(next);
  });

  it("doesn't count a quiet cron run as unread or notify about it", () => {
    const before = thread({ status: "running", lastSeq: 10, lastVisibleSeq: 4 });
    const after = thread({ status: "idle", lastSeq: 12, lastVisibleSeq: 4 });
    expect(isUnread(after, { t1: 4 })).toBe(false);
    expect(attentionFor(before, after, { name: "Bot" })).toBeNull();
    const news = thread({ status: "idle", lastSeq: 12, lastVisibleSeq: 12 });
    expect(isUnread(news, { t1: 4 })).toBe(true);
    expect(attentionFor(before, news, { name: "Bot" })?.kind).toBe("finished");
  });

  it("notifies when a thread starts waiting or a turn finishes", () => {
    const bot = { name: "Cody" };
    expect(attentionFor(undefined, thread({ status: "waiting" }), bot)).toBeNull();
    expect(
      attentionFor(thread({ status: "running" }), thread({ status: "waiting" }), bot),
    ).toMatchObject({ kind: "waiting", title: "Cody is waiting for you" });
    expect(
      attentionFor(
        thread({ status: "running" }),
        thread({ status: "idle", lastMessagePreview: "All set" }),
        bot,
      ),
    ).toMatchObject({ kind: "finished", body: "All set" });
    expect(attentionFor(thread({ status: "idle" }), thread({ status: "idle" }), bot)).toBeNull();
  });

  it("a muted bot only speaks up when it's waiting", () => {
    const before = thread({ status: "running" });
    const after = (status: "idle" | "waiting" | "error") =>
      attentionFor(
        before,
        thread({ status, lastMessagePreview: "All set" }),
        { name: "Cody" },
        true,
      );
    expect(after("idle")).toBeNull();
    expect(after("error")).toBeNull();
    expect(after("waiting")).toMatchObject({ kind: "waiting" });
  });
});
