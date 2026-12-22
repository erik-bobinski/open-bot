import { describe, expect, it } from "vite-plus/test";

import { mentionParts, mentionsIn } from "./mentions.ts";

const bots = [
  { id: "r", name: "Research" },
  { id: "rb", name: "Research Bot" },
  { id: "z", name: "Zoë" },
];

describe("mentions", () => {
  it("prefers the longest name, in any case", () => {
    expect(mentionsIn("hey @research bot, look", bots)).toEqual({ ids: ["rb"], everyone: false });
    expect(mentionsIn("hey @Research, look", bots).ids).toEqual(["r"]);
    expect(mentionsIn("@Zoë?", bots).ids).toEqual(["z"]);
  });
  it("ignores emails, longer words and names nobody has", () => {
    expect(mentionsIn("me@research.com @Researcher @Nobody", bots).ids).toEqual([]);
  });
  it("knows everyone", () => {
    expect(mentionsIn("@everyone hi @Research", bots)).toEqual({ ids: ["r"], everyone: true });
    expect(mentionsIn("@all", bots).everyone).toBe(true);
    expect(mentionsIn("@allison", bots).everyone).toBe(false);
  });
  it("keeps the text around mentions as it was", () => {
    const text = "ask @Research Bot (or @zoë).";
    const parts = mentionParts(text, bots);
    expect(parts.map((p) => p.text).join("")).toBe(text);
    expect(parts.filter((p) => p.type === "mention").map((p) => p.text)).toEqual([
      "@Research Bot",
      "@zoë",
    ]);
  });
});
