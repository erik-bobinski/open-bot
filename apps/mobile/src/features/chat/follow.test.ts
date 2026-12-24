import { describe, expect, it } from "vite-plus/test";

import { AT_NEWEST, holdPosition, scrolled } from "./follow.ts";

/** The chat's list, moving as iOS moves it (RCTScrollViewComponentView). */
const chat = () => {
  let height = 3000;
  let target = 0;
  let follow = AT_NEWEST;
  const moved = (offset: number) => (follow = scrolled(follow, offset, height));
  return {
    /** A row lands at the bottom: the offset moves by its height, and so does a scroll under way. */
    row: (tall: number) => {
      const { autoscrollToTopThreshold: threshold } = holdPosition(follow.following);
      target = threshold !== undefined && follow.offset <= threshold ? 0 : target + tall;
      height += tall;
      moved(follow.offset + tall);
    },
    /** Something at the bottom goes away or folds up: no scrolling, so nothing says so. */
    shrink: (by: number) => {
      height -= by;
    },
    /** The scroll under way gets this far (1: it's done). */
    scroll: (part: number) => moved(follow.offset + (target - follow.offset) * part),
    /** A finger, or VoiceOver, scrolls up. */
    up: (by: number) => {
      target = follow.offset + by;
      for (let i = 1; i <= 10; i++) moved(target - by + (by * i) / 10);
    },
    get offset() {
      return follow.offset;
    },
    get following() {
      return follow.following;
    },
  };
};

describe("a chat's scrolling", () => {
  it("follows a reply whose rows land while it's still scrolling to the last one", () => {
    const list = chat();
    list.row(74); // your message
    list.scroll(0.1);
    list.row(52); // "Thinking…"
    list.scroll(0.2);
    list.row(40); // "Show activity"
    list.scroll(1);
    expect(list.offset).toBe(0);
    expect(list.following).toBe(true);
  });

  it("follows after the status line has gone and an activity log was folded up", () => {
    const list = chat();
    list.up(20);
    list.shrink(300);
    list.row(74);
    expect(list.following).toBe(true);
    list.row(52);
    list.scroll(1);
    expect(list.offset).toBe(0);
  });

  it("stays where someone reads, whatever lands", () => {
    const list = chat();
    list.up(300);
    list.row(74);
    list.scroll(1);
    list.row(52);
    list.scroll(1);
    expect(list.offset).toBe(300 + 74 + 52);
    expect(list.following).toBe(false);
  });

  it("lets go when someone scrolls up while it's catching up", () => {
    const list = chat();
    list.row(74);
    list.scroll(0.1);
    list.up(60);
    const { offset } = list;
    list.row(52);
    list.scroll(1);
    expect(list.offset).toBe(offset + 52);
  });

  it("follows again once someone is back at the newest message", () => {
    const list = chat();
    list.up(300);
    list.up(-290);
    list.row(74);
    list.scroll(1);
    expect(list.offset).toBe(0);
  });
});
