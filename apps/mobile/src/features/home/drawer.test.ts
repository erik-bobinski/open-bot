import { describe, expect, it } from "vite-plus/test";

import { drawerWidth, othersUnread, restOfTheWay, settles, swipeRight } from "./drawer.ts";

describe("the drawer", () => {
  it("leaves some of the chat in view, and isn't stretched on a wide screen", () => {
    expect(drawerWidth(402)).toBe(320);
    expect(drawerWidth(320)).toBe(238);
    expect(drawerWidth(874)).toBe(360);
    expect(drawerWidth(1366)).toBe(360);
  });

  it("opens from the edge and from beside a message; a swipe on the message replies", () => {
    expect(swipeRight(120, true)).toBe("reply");
    expect(swipeRight(30, true)).toBe("reply");
    expect(swipeRight(29, true)).toBe("drawer");
    expect(swipeRight(3, false)).toBe("drawer");
    expect(swipeRight(360, false)).toBe("drawer");
  });

  it("goes to the nearer side when it's let go slowly", () => {
    expect(settles({ x: 150, width: 320, velocity: 0 })).toBe(false);
    expect(settles({ x: 170, width: 320, velocity: 0 })).toBe(true);
  });

  it("counts on where it was still going", () => {
    expect(settles({ x: 130, width: 320, velocity: 230 })).toBe(true);
    expect(settles({ x: 190, width: 320, velocity: -230 })).toBe(false);
    expect(settles({ x: 109, width: 320, velocity: 212 })).toBe(false);
  });

  it("goes with a flick, however far it got", () => {
    expect(settles({ x: 20, width: 320, velocity: 900 })).toBe(true);
    expect(settles({ x: 310, width: 320, velocity: -900 })).toBe(false);
  });

  it("takes as long as there's left to go", () => {
    expect(restOfTheWay(0, 320, 320)).toBe(300);
    expect(restOfTheWay(160, 320, 320)).toBe(150);
    expect(restOfTheWay(315, 320, 320)).toBe(120);
  });

  it("says there's something unread in another chat, unless that one is muted", () => {
    const chat = (id: string, unread: boolean, muted = false) => ({ id, unread, muted });
    expect(othersUnread([chat("a", true), chat("b", false)], "a")).toBe(false);
    expect(othersUnread([chat("a", true), chat("b", true)], "a")).toBe(true);
    expect(othersUnread([chat("a", false), chat("b", true, true)], "a")).toBe(false);
  });
});
