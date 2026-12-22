import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { Avatar, AVATAR_SHAPES, CREATURES, knownShape } from "./domain.ts";

describe("avatar shapes", () => {
  const decode = Schema.decodeUnknownSync(Avatar);
  it("keeps ours as they are, both ways", () => {
    for (const shape of AVATAR_SHAPES) {
      expect(decode({ shape, color: "blue" }).shape).toBe(shape);
      expect(Schema.encodeSync(Avatar)({ shape, color: "blue" }).shape).toBe(shape);
    }
  });
  it("turns a shape we don't have into a creature, the same one each time", () => {
    const { shape } = decode({ shape: "pebble", color: "blue" });
    expect(CREATURES).toContain(shape);
    expect(knownShape("pebble")).toBe(shape);
    expect(CREATURES).toContain(knownShape("pebble", "some-bot-id"));
  });
});
