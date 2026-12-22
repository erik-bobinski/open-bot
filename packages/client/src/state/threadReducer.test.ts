import type { ThreadEvent, ThreadStreamItem } from "@open-bot/contracts";
import { describe, expect, it } from "vite-plus/test";

import { emptyThreadView, isQueued, pendingApprovals, reduceThreadAll } from "./threadReducer.ts";

const ev = (seq: number, event: ThreadEvent, ephemeral = false): ThreadStreamItem => ({
  _tag: "Event",
  envelope: { threadId: "t1", seq, at: 1000 + seq, ephemeral, event },
});

describe("reduceThread", () => {
  it("records where a windowed replay started, and keeps it across resumes", () => {
    const opened = reduceThreadAll(emptyThreadView("t1"), [
      ev(257, { _tag: "UserMessage", itemId: "u", text: "hi" }),
      { _tag: "Synchronized", lastSeq: 257, firstSeq: 257 },
    ]);
    expect(opened.firstSeq).toBe(257);
    const resumed = reduceThreadAll(opened, [{ _tag: "Synchronized", lastSeq: 257 }]);
    expect(resumed.firstSeq).toBe(257);
    expect(emptyThreadView("t2").firstSeq).toBe(1);
  });

  it("keeps one reaction from each side, also for a message on an older page", () => {
    const react = (seq: number, emoji: string | null, bot = false) =>
      ev(seq, { _tag: "Reacted", itemId: "a1", emoji, ...(bot ? { bot } : {}) });
    const view = reduceThreadAll(emptyThreadView("t1"), [react(1, "👍"), react(2, "👀", true)]);
    expect(view.reactions.a1).toEqual({ user: "👍", bot: "👀" });
    expect(view.order).toEqual([]);
    const changed = reduceThreadAll(view, [react(3, "🎉"), react(4, null, true)]);
    expect(changed.reactions.a1).toEqual({ user: "🎉" });
  });

  it("streams deltas then replaces them with the final message", () => {
    const view = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "hi" }),
      ev(2, { _tag: "TurnStarted", turnId: "turn1" }),
      ev(2, { _tag: "AssistantDelta", itemId: "a1", text: "Hel" }, true),
      ev(2, { _tag: "AssistantDelta", itemId: "a1", text: "lo" }, true),
    ]);
    expect(view.order).toEqual(["u1", "a1"]);
    expect(view.items.a1).toMatchObject({ type: "assistant", text: "Hello", streaming: true });
    expect(view.activeTurnId).toBe("turn1");
    expect(view.lastSeq).toBe(2);

    const done = reduceThreadAll(view, [
      ev(3, { _tag: "AssistantMessage", itemId: "a1", text: "Hello there" }),
      ev(4, { _tag: "TurnFinished", turnId: "turn1", status: "completed", error: null }),
    ]);
    expect(done.items.a1).toMatchObject({ text: "Hello there", streaming: false });
    expect(done.activeTurnId).toBeNull();
    expect(done.lastSeq).toBe(4);
  });

  it("upserts tool calls and resolves approvals", () => {
    const view = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, {
        _tag: "ToolCall",
        itemId: "c1",
        kind: "command",
        title: "ls",
        input: "ls -la",
        status: "running",
        output: null,
      }),
      ev(2, {
        _tag: "ApprovalRequested",
        requestId: "r1",
        kind: "command",
        title: "rm",
        detail: "rm -rf build",
      }),
      ev(3, {
        _tag: "ToolCall",
        itemId: "c1",
        kind: "command",
        title: "ls",
        input: "ls -la",
        status: "completed",
        output: "a b",
      }),
    ]);
    expect(view.order).toEqual(["c1", "approval:r1"]);
    expect(view.items.c1).toMatchObject({ status: "completed", output: "a b" });
    expect(pendingApprovals(view)).toHaveLength(1);

    const resolved = reduceThreadAll(view, [
      ev(4, { _tag: "ApprovalResolved", requestId: "r1", decision: "deny" }),
    ]);
    expect(resolved.items["approval:r1"]).toMatchObject({ decision: "deny" });
    expect(pendingApprovals(resolved)).toHaveLength(0);
  });

  it("ignores replayed events and tracks seq only from persisted events", () => {
    const first = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "a" }),
      { _tag: "Synchronized", lastSeq: 1 },
      ev(1, { _tag: "AssistantDelta", itemId: "a1", text: "x" }, true),
    ]);
    expect(first.synchronized).toBe(true);
    expect(first.lastSeq).toBe(1);
    const replayed = reduceThreadAll(first, [
      ev(1, { _tag: "UserMessage", itemId: "u1", text: "CHANGED" }),
    ]);
    expect(replayed.items.u1).toMatchObject({ text: "a" });
  });

  it("records failed turns inline", () => {
    const view = reduceThreadAll(emptyThreadView("t1"), [
      ev(1, { _tag: "TurnStarted", turnId: "x" }),
      ev(2, { _tag: "TurnFinished", turnId: "x", status: "failed", error: "boom" }),
      ev(3, { _tag: "Notice", level: "info", text: "Session resumed" }),
    ]);
    expect(view.activeTurnId).toBeNull();
    expect(view.order).toEqual(["turn-start:x", "turn:x", expect.stringMatching(/^notice:/)]);
    expect(view.items["turn:x"]).toMatchObject({ type: "turnError", error: "boom" });
  });
});

it("marks only messages after the active turn start as queued", () => {
  const file = {
    id: "a",
    name: "image.png",
    kind: "image",
    mimeType: "image/png",
    size: 42,
  } as const;
  const first = reduceThreadAll(emptyThreadView("t1"), [
    ev(1, { _tag: "UserMessage", itemId: "u1", text: "start" }),
    ev(2, { _tag: "TurnStarted", turnId: "one" }),
    ev(3, { _tag: "UserMessage", itemId: "u2", text: "", attachments: [file] }),
  ]);
  expect(first.items.u2).toMatchObject({ attachments: [file] });
  expect(
    Object.values(first.items)
      .filter((item) => isQueued(item, first))
      .map((item) => item.id),
  ).toEqual(["u2"]);
  const between = reduceThreadAll(first, [
    ev(4, { _tag: "TurnFinished", turnId: "one", status: "completed", error: null }),
  ]);
  expect(
    Object.values(between.items)
      .filter((item) => isQueued(item, between))
      .map((item) => item.id),
  ).toEqual(["u2"]);
  const next = reduceThreadAll(between, [ev(5, { _tag: "TurnStarted", turnId: "two" })]);
  const stopped = reduceThreadAll(first, [
    ev(4, { _tag: "Notice", level: "info", text: "Stopped. 1 queued message wasn't sent." }),
  ]);
  expect(Object.values(stopped.items).some((item) => isQueued(item, stopped))).toBe(false);
  expect(Object.values(next.items).some((item) => isQueued(item, next))).toBe(false);
});

it("distinguishes a declined command from a failed one", () => {
  const view = reduceThreadAll(emptyThreadView("t1"), [
    ev(1, {
      _tag: "ToolCall",
      itemId: "tool",
      kind: "command",
      title: "Run command",
      input: "pwd",
      status: "running",
      output: null,
    }),
    ev(2, {
      _tag: "ApprovalRequested",
      requestId: "r1",
      kind: "command",
      title: "Run a command",
      detail: "$ pwd\nin /tmp",
    }),
    ev(3, { _tag: "ApprovalResolved", requestId: "r1", decision: "deny" }),
    ev(4, {
      _tag: "ToolCall",
      itemId: "tool",
      kind: "command",
      title: "Run command",
      input: "pwd",
      status: "failed",
      output: null,
    }),
    ev(5, {
      _tag: "ToolCall",
      itemId: "other",
      kind: "command",
      title: "Run command",
      input: "false",
      status: "failed",
      output: null,
    }),
  ]);
  expect(view.items.tool).toMatchObject({ denied: true });
  expect(view.items.other).not.toHaveProperty("denied");
});
