import { AVATAR_COLOR_NAMES } from "@open-bot/contracts";
import { describe, expect, it } from "vite-plus/test";

import { BUBBLE_COLORS } from "./avatar.ts";

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const v = parseInt(hex.slice(at, at + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

describe("your bubbles in a bot's color", () => {
  it("can be read, whichever color the bot has", () => {
    for (const color of AVATAR_COLOR_NAMES) {
      const bubble = BUBBLE_COLORS[color];
      if (bubble) expect(contrast(bubble.background, bubble.text), color).toBeGreaterThan(4.5);
    }
  });
});
