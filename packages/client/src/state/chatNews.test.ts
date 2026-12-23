import type { Group, Thread } from "@open-bot/contracts";
import { describe, expect, it } from "vite-plus/test";

import { chatNews } from "./chatNews.ts";

const news = (thread: Partial<Thread>, group: Partial<Group> = {}) =>
  chatNews(
    "cody",
    {
      threads: {
        chat: { id: "chat", botId: "cody", status: "idle", lastSeq: 4, ...thread } as Thread,
      },
    },
    { groups: { team: { id: "team", lastVisibleSeq: 1, ...group } as Group } },
  );

describe("chatNews", () => {
  it("changes when the bot starts, and again when it's done", () => {
    const [before, busy, after] = [
      news({}),
      news({ status: "running", lastSeq: 5 }),
      news({ lastSeq: 9 }),
    ];
    expect(new Set([before, busy, after]).size).toBe(3);
    expect(news({ status: "running", lastSeq: 7 })).toBe(busy);
  });
  it("leaves other bots' chats out", () => {
    expect(news({ botId: "alice", lastSeq: 5 })).toBe(news({ botId: "alice", lastSeq: 6 }));
  });
  it("follows a group's messages", () => {
    const team = (lastVisibleSeq: number) =>
      chatNews("team", { threads: {} }, { groups: { team: { lastVisibleSeq } as Group } });
    expect(team(1)).not.toBe(team(2));
  });
});
