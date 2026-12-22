import { describe, expect, it } from "vite-plus/test";

import { sameAvatar, unusedAvatar } from "./avatars.ts";
import type { Avatar } from "./domain.ts";
import { AVATAR_COLOR_NAMES, AVATAR_SHAPES, CREATURES } from "./looks.ts";

const duck: Avatar = { shape: "duck", color: "yellow" };

describe("a new bot's look", () => {
  it("is what was asked for when nobody has it", () => {
    expect(unusedAvatar([], duck)).toEqual(duck);
    expect(unusedAvatar([{ shape: "frog", color: "yellow" }], duck)).toEqual(duck);
  });
  it("is another shape when that one is taken, whatever its color", () => {
    for (let i = 0; i < 50; i++) {
      const next = unusedAvatar([duck], { shape: "duck", color: "blue" });
      expect(next.shape).not.toBe("duck");
      expect(next.color).toBe("blue");
      expect(unusedAvatar([duck], duck).color).not.toBe("yellow");
    }
  });
  it("never repeats while there are shapes left, nor a color while there are colors left", () => {
    const team: Avatar[] = [];
    for (let i = 0; i < AVATAR_SHAPES.length; i++) team.push(unusedAvatar(team));
    expect(new Set(team.map((a) => a.shape)).size).toBe(AVATAR_SHAPES.length);
    const colors = AVATAR_COLOR_NAMES.length;
    expect(new Set(team.slice(0, colors).map((a) => a.color)).size).toBe(colors);
    expect(team.slice(0, 8).every((a) => (CREATURES as readonly string[]).includes(a.shape))).toBe(
      true,
    );
    // Out of shapes: still not the same look as anyone.
    const next = unusedAvatar(team);
    expect(team.some((a) => sameAvatar(a, next))).toBe(false);
  });
});
