import type { Bot } from "@open-bot/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  arrangeBots,
  moveBot,
  rosterOrder,
  rosterRows,
  unreadRows,
  useBotOrder,
} from "./roster.ts";

const bot = (id: string, updatedAt: number): Bot => ({
  id,
  name: id.toUpperCase(),
  avatar: { shape: "fox", color: "orange" },
  provider: "codex",
  model: null,
  cwd: "/",
  instructions: "",
  runtimeMode: "full-access",
  computerUse: false,
  computerDesktop: "mine",
  keepDesktopRunning: false,
  reasoningEffort: null,
  createdAt: 0,
  updatedAt,
});

const bots = [bot("a", 1), bot("b", 4), bot("c", 3), bot("d", 2)];
const ids = (order: readonly string[], pinned: readonly string[] = []) =>
  rosterOrder(bots, [], pinned, order).map((b) => b.id);

beforeEach(() => useBotOrder.setState({ ids: [] }));

describe("rosterOrder", () => {
  it("is most recently active first until arranged, pinned on top", () => {
    expect(ids([])).toEqual(["b", "c", "d", "a"]);
    expect(ids([], ["d"])).toEqual(["d", "b", "c", "a"]);
  });

  it("follows the arrangement, with bots it doesn't know first", () => {
    expect(ids(["a", "b", "c", "d"])).toEqual(["a", "b", "c", "d"]);
    expect(ids(["a", "c"])).toEqual(["b", "d", "a", "c"]);
    expect(ids(["a", "b", "c", "d"], ["c"])).toEqual(["c", "a", "b", "d"]);
  });
});

describe("arranging", () => {
  it("moves a bot within its group and keeps the other group's slots", () => {
    const roster = ["c", "a", "b", "d"]; // c pinned
    moveBot(roster, ["a", "b", "d"], "d", 0);
    expect(useBotOrder.getState().ids).toEqual(["c", "d", "a", "b"]);
    arrangeBots(["c", "d", "a", "b"], ["b", "a", "d"]);
    expect(useBotOrder.getState().ids).toEqual(["c", "b", "a", "d"]);
  });

  it("ignores a bot that isn't in the group", () => {
    moveBot(["a", "b"], ["a", "b"], "z", 0);
    expect(useBotOrder.getState().ids).toEqual([]);
  });
});

describe("unread only", () => {
  const rows = rosterRows(bots, [], [], ["d"], []);
  const unread = (row: { id: string }) => row.id === "a" || row.id === "d";
  it("leaves out what's read, in the same order, and counts it", () => {
    const shown = unreadRows(rows, unread, true);
    expect(shown.rows.map((row) => row.id)).toEqual(["d", "a"]);
    expect(shown.hidden).toBe(2);
    expect(unreadRows(rows, () => false, true)).toEqual({ rows: [], hidden: 4 });
  });

  it("shows everything when it's off", () => {
    expect(unreadRows(rows, unread, false)).toEqual({ rows, hidden: 0 });
  });
});
