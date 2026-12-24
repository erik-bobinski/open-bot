import { describe, expect, it } from "vite-plus/test";

import { menuPlace } from "./menuPlace.ts";

const screen = { width: 402, height: 874 };
const insets = { top: 62, bottom: 34 };
const menu = { width: 275, height: 228 };
const place = (from: Parameters<typeof menuPlace>[0]["from"], more = {}) =>
  menuPlace({ screen, insets, from, menu, ...more });

describe("a menu", () => {
  it("opens over the composer's + and starts where it does", () => {
    const at = place({ x: 37, y: 803, width: 34, height: 34 });
    expect(at).toEqual({ x: 37, y: 803 - 8 - 228, height: 228, corner: "bottom left" });
  });

  it("opens under a button at the top, toward the middle", () => {
    const at = place({ x: 350, y: 70, width: 40, height: 40 });
    expect(at).toEqual({ x: 390 - 275, y: 118, height: 228, corner: "top right" });
  });

  it("goes with a row of the list from its left, under it or over it", () => {
    expect(place({ x: 8, y: 200, width: 386, height: 65 })).toMatchObject({ x: 12, y: 273 });
    expect(place({ x: 8, y: 760, width: 386, height: 65 }).y).toBe(760 - 8 - 228);
  });

  it("is on the screen from anywhere, however long, and scrolls when it has to", () => {
    for (const height of [100, 450, 2000])
      for (const size of [screen, { width: 874, height: 402 }])
        for (let y = 0; y < size.height; y += 40)
          for (const x of [0, 180, size.width - 40]) {
            const at = place(
              { x, y, width: 40, height: 40 },
              { screen: size, menu: { width: 275, height } },
            );
            expect(at.x).toBeGreaterThanOrEqual(12);
            expect(at.x + 275).toBeLessThanOrEqual(size.width - 12);
            if (at.height > 0) {
              expect(at.y).toBeGreaterThanOrEqual(insets.top);
              expect(at.y + at.height).toBeLessThanOrEqual(size.height - insets.bottom);
            }
          }
  });
});
