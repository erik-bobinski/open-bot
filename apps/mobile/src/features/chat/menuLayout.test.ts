import { describe, expect, it } from "vite-plus/test";

import { menuLayout } from "./menuLayout.ts";

const phone = { width: 402, height: 874 };
const insets = { top: 62, bottom: 34, left: 0, right: 0 };
const bar = { width: 292, height: 56 };
const menu = { width: 238, height: 257 };

const place = (y: number, height: number, more: Partial<Parameters<typeof menuLayout>[0]> = {}) =>
  menuLayout({
    screen: phone,
    insets,
    bubble: { x: 16, y, width: 315, height },
    bar,
    menu,
    yours: false,
    ...more,
  });

describe("a message's menu", () => {
  it("stays on the screen, wherever the message is and however long", () => {
    for (const height of [39, 120, 300, 900, 5000])
      for (const y of [-4900, -300, 0, 60, 400, 800]) {
        const at = place(y, height);
        expect(at.bar!.y).toBeGreaterThanOrEqual(insets.top);
        expect(at.bubble.y).toBeGreaterThan(at.bar!.y + bar.height);
        expect(at.menu.y).toBeGreaterThan(at.bubble.y + at.bubble.height * at.bubble.scale);
        expect(at.menu.y + at.menu.height).toBeLessThanOrEqual(phone.height - insets.bottom);
        expect(at.bubble.x + 315 * at.bubble.scale).toBeLessThanOrEqual(phone.width - 16);
        expect(at.bubble.height).toBeGreaterThan(0);
      }
  });

  it("leaves a message where it is when there's room around it", () => {
    expect(place(300, 80).bubble.y).toBe(300);
  });

  it("goes on showing the part of a long message that was on the screen", () => {
    const at = place(-1000, 3000);
    expect(at.skipped).toBe(at.bubble.y + 1000);
    // Held at its very end, it can't skip past it.
    const end = place(-4900, 5000);
    expect(end.skipped).toBe(5000 - end.bubble.height);
  });

  it("is on the right for a message of yours", () => {
    const at = place(300, 60, { bubble: { x: 186, y: 300, width: 200, height: 60 }, yours: true });
    expect(at.bubble.x + 200 * at.bubble.scale).toBeCloseTo(386);
    expect(at.menu.x + menu.width).toBeCloseTo(386);
  });

  it("is beside the message on a phone on its side", () => {
    const at = place(20, 300, {
      screen: { width: 874, height: 402 },
      insets: { top: 0, bottom: 20, left: 62, right: 62 },
      bubble: { x: 16, y: 20, width: 700, height: 300 },
    });
    expect(at.menu.x).toBeGreaterThan(at.bubble.x + 700 * at.bubble.scale);
    expect(at.menu.x + menu.width).toBeLessThanOrEqual(874 - 62);
    expect(at.menu.y + at.menu.height).toBeLessThanOrEqual(402 - 20);
    expect(at.bubble.y + at.bubble.height * at.bubble.scale).toBeLessThanOrEqual(402 - 20);
  });
});
