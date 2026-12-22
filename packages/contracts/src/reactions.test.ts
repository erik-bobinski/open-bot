import { expect, it } from "vite-plus/test";

import { understood } from "./events.ts";
import { REACTIONS, reactionFor } from "./reactions.ts";

it("knows an emoji however it's written", () => {
  for (const emoji of REACTIONS) expect(reactionFor(emoji)).toBe(emoji);
  expect(reactionFor("❤")).toBe("❤️");
  expect(reactionFor("👍🏽")).toBe("👍");
  expect(reactionFor("🍕")).toBeNull();
  expect(reactionFor("")).toBeNull();
});

it("keeps newer events from apps that can't read them", () => {
  const reacted = { _tag: "Reacted", itemId: "a", emoji: "👍" } as const;
  expect(understood(reacted)).toBe(false);
  expect(understood(reacted, ["Reacted"])).toBe(true);
  expect(understood({ _tag: "TurnStarted", turnId: "t" })).toBe(true);
});
