import type { Bot, Group, ThreadEvent, ThreadStreamItem } from "@open-bot/contracts";
import { describe, expect, it } from "vite-plus/test";

import { holesFor, tilePath, tiles } from "../avatarCluster.ts";
import { mentionToken } from "../lib/mentionToken.ts";
import { groupAttentionFor, isUnread, markUnread, useSeen } from "./attention.ts";
import { groupLine, groupTitle, nameList, presenceText } from "./groups.ts";
import { WITTY } from "./phrases.ts";
import { rosterRows } from "./roster.ts";
import { emptyThreadView, reduceThreadAll } from "./threadReducer.ts";
import { buildGroupBlocks, groupToolLine, type ToolItem } from "./transcript.ts";

const bots = { a: { name: "Alice" }, b: { name: "Bob" }, c: { name: "Cara" } };
const group = (patch: Partial<Group> = {}): Group => ({
  id: "g",
  name: "",
  description: "",
  avatar: null,
  memberIds: ["a", "b"],
  lastMessagePreview: "",
  lastSpeakerId: null,
  lastSeq: 0,
  lastVisibleSeq: 0,
  turns: [],
  createdAt: 0,
  updatedAt: 5,
  ...patch,
});

describe("group names and lines", () => {
  it("lists names the way people do", () => {
    expect(nameList(["A"])).toBe("A");
    expect(nameList(["A", "B", "C"])).toBe("A, B and C");
    expect(nameList(["A", "B", "C", "D", "E"])).toBe("A, B and 3 others");
    expect(groupTitle(group(), bots)).toBe("Alice and Bob");
    expect(groupTitle(group({ name: "Trip" }), bots)).toBe("Trip");
  });
  it("says who's doing what", () => {
    const tool = { kind: "command", title: "Bash" };
    expect(presenceText([], bots)).toBe("");
    expect(presenceText([{ botId: "a", phase: "reading", tool: null }], bots)).toBe(
      "Alice is reading…",
    );
    expect(
      presenceText(
        [
          { botId: "a", phase: "working", tool },
          { botId: "b", phase: "reading", tool: null },
        ],
        bots,
      ),
    ).toBe("Alice · Running a command · Bob is reading…");
    expect(
      presenceText(
        [
          { botId: "a", phase: "working", tool },
          { botId: "b", phase: "typing", tool: null },
        ],
        bots,
      ),
    ).toBe("Alice and Bob are working…");
    expect(presenceText([{ botId: "a", phase: "waiting", tool: null }], bots)).toBe(
      "Alice is waiting for you",
    );
  });
  it("words one bot's work its own way, given which line it's at", () => {
    const line = (phase: "working" | "typing", kind?: string) =>
      presenceText(
        [{ botId: "a", phase, tool: kind ? { kind, title: "Bash" } : null }],
        bots,
        0,
      ).replace(/^Alice · |…$/g, "");
    expect(WITTY.command).toContain(line("working", "command"));
    expect(WITTY.thinking).toContain(line("working"));
    expect(line("typing")).toBe("Alice is typing");
  });
  it("shows the last speaker, and reading doesn't replace that", () => {
    const g = group({
      lastMessagePreview: "**Pasta**",
      lastSpeakerId: "a",
      turns: [{ botId: "b", phase: "reading", tool: null }],
    });
    expect(groupLine(g, bots)).toEqual({ text: "Alice: Pasta", tone: "normal" });
    expect(groupLine({ ...g, lastSpeakerId: null }, bots).text).toBe("Pasta");
  });
});

describe("group notifications", () => {
  const before = group({ lastVisibleSeq: 1, lastSpeakerId: null, lastMessagePreview: "hi" });
  const after = group({ lastVisibleSeq: 2, lastSpeakerId: "a", lastMessagePreview: "Pasta" });
  it("speaks up for each bot's message, not the user's", () => {
    expect(groupAttentionFor(before, after, bots, false)).toMatchObject({
      title: "Alice and Bob",
      body: "Alice: Pasta",
    });
    expect(groupAttentionFor(after, { ...before, lastVisibleSeq: 3 }, bots, false)).toBeNull();
  });
  it("muted, only when a bot needs the user", () => {
    expect(groupAttentionFor(before, after, bots, true)).toBeNull();
    const waiting = { ...before, turns: [{ botId: "b", phase: "waiting" as const, tool: null }] };
    expect(groupAttentionFor(before, waiting, bots, true)).toMatchObject({
      body: "Bob is waiting for you",
    });
  });
});

describe("marking a chat unread", () => {
  it("works when the last thing in it was a quiet event", () => {
    const chat = { id: "g", lastSeq: 9, lastVisibleSeq: 6 };
    useSeen.setState({ seen: { g: 9 }, initialized: true });
    markUnread(chat);
    expect(isUnread(chat, useSeen.getState().seen)).toBe(true);
  });
});

describe("group blocks", () => {
  let seq = 0;
  const ev = (event: ThreadEvent, botId?: string): ThreadStreamItem => ({
    _tag: "Event",
    envelope: {
      threadId: "g",
      seq: ++seq,
      at: 2_000_000_000_000 + seq,
      ephemeral: false,
      ...(botId ? { botId } : {}),
      event,
    },
  });
  const step = (id: string): ThreadEvent => ({
    _tag: "ToolCall",
    itemId: id,
    kind: "command",
    title: "Bash",
    input: "ls",
    status: "completed",
    output: null,
  });
  const text = (id: string): ThreadEvent => ({ _tag: "AssistantMessage", itemId: id, text: id });
  it("groups each bot's run, with its steps folded above its message", () => {
    const view = reduceThreadAll(emptyThreadView("g"), [
      ev({ _tag: "UserMessage", itemId: "u", text: "hi" }),
      ev(step("s1"), "a"),
      ev(step("s2"), "a"),
      ev(text("m1"), "a"),
      ev(text("m2"), "a"),
      ev(step("s3"), "b"),
      ev(text("m3"), "b"),
      ev({ _tag: "MemberAdded", bot: { id: "c", name: "Cara" } }),
    ]);
    const shape = buildGroupBlocks(view).map((b) => [
      b.block.type === "item" ? b.block.item.type : b.block.type,
      b.from,
      b.first,
      b.last,
    ]);
    expect(shape).toEqual([
      ["time", null, false, false],
      ["user", null, false, false],
      ["activity", "a", true, false],
      ["assistant", "a", false, false],
      ["assistant", "a", false, true],
      ["activity", "b", true, false],
      ["assistant", "b", false, true],
      ["member", null, false, false],
    ]);
  });
});

describe("a bot's group chat tools", () => {
  it("become a row that opens the group", () => {
    const item = (tool: string, output: string) =>
      ({
        type: "tool",
        kind: "mcp",
        title: `mcp__open-memory__${tool}`,
        status: "completed",
        output,
      }) as ToolItem;
    expect(
      groupToolLine(
        item("group_chat_create", 'Created the group chat "The \\"A\\" team" (g-1).\nIt has…'),
      ),
    ).toEqual({ action: "Created group chat", name: 'The "A" team', groupId: "g-1" });
    expect(
      groupToolLine(item("group_chat_post", 'Posted in the group chat "Trip" (g-2).')),
    ).toMatchObject({ action: "Posted in", groupId: "g-2" });
    expect(groupToolLine(item("group_chat_list", '- "Trip" with Alice'))).toBeNull();
  });
});

describe("the roster with groups", () => {
  it("orders bots and groups together: pins, then recency", () => {
    const bot = (id: string, updatedAt: number) => ({ id, name: id, updatedAt }) as Bot;
    const ids = (pinned: string[], order: string[] = []) =>
      rosterRows([bot("a", 9), bot("b", 1)], [], [group()], pinned, order).map((r) => r.id);
    expect(ids([])).toEqual(["a", "g", "b"]);
    expect(ids(["g"])).toEqual(["g", "a", "b"]);
    expect(ids([], ["b", "g", "a"])).toEqual(["b", "g", "a"]);
  });
});

describe("the avatar cluster", () => {
  it("fits its frame, with holes only where tiles overlap", () => {
    for (const n of [1, 2, 3, 4])
      for (const t of tiles(n, 36)) expect(t.x + t.size).toBeLessThanOrEqual(36.001);
    const holes = holesFor(tiles(2, 36), 0, 36);
    expect(holes).toHaveLength(1);
    expect(tilePath(22, holes).match(/M/g)).toHaveLength(2);
    expect(holesFor(tiles(2, 36), 1, 36)).toEqual([]);
    for (const n of [3, 4])
      for (let i = 0; i < n; i++) expect(holesFor(tiles(n, 36), i, 36)).toEqual([]);
  });
});

describe("the mention being typed", () => {
  it("starts at a word and ends with the line", () => {
    expect(mentionToken("hey @al", 7)).toEqual({ start: 4, query: "al" });
    expect(mentionToken("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionToken("me@al", 5)).toBeNull();
    expect(mentionToken("@al\nx", 5)).toBeNull();
  });
});
