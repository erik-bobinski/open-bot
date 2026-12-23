import { describe, expect, it } from "vite-plus/test";

import { mentionParts, mentionsIn, namedParts } from "./mentions.ts";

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

describe("bots called by name in a bot's message", () => {
  const roster = [
    { id: "p", name: "Personal" },
    { id: "c", name: "Coder" },
    { id: "t", name: "Parcel tracker" },
    { id: "e", name: "Tea Time Bot" },
    { id: "l", name: "lamp finder" },
  ];
  const named = (text: string, whole = false) =>
    namedParts(text, roster, whole).flatMap((p) => (p.type === "mention" ? [p.id] : []));

  it("finds names of several words in any case, and mentions", () => {
    expect(named("Parcel tracker is the newest bot on your roster.")).toEqual(["t"]);
    expect(named("i asked tea time bot and Lamp Finder, then @coder")).toEqual(["e", "l", "c"]);
  });
  it("finds a one-word name where only a name has a capital", () => {
    expect(named("Want me to loop in Coder or Personal?")).toEqual(["c", "p"]);
    expect(named("Personal's new voice leads with the answer.")).toEqual(["p"]);
    expect(named("Coder’s on it. I told (Personal) too")).toEqual(["c", "p"]);
    expect(named("Coder", true)).toEqual(["c"]);
    expect(named("coder", true)).toEqual(["c"]);
  });
  it("leaves the same words alone when they're just words", () => {
    for (const text of [
      "Personal taste, really. Coder jokes aside, it's a personal choice.",
      "I'm no coder.",
      "It's in your Personal Finance sheet",
      "Options:\n- Personal\n- Work",
      "Coders and Personalized mail",
      "A parcel trackers' forum",
    ])
      expect(named(text), text).toEqual([]);
  });
  it("keeps the text around names as it was, and never counts them as mentions", () => {
    const text = "Ask Parcel tracker, or Coder's @Personal.";
    expect(
      namedParts(text, roster)
        .map((p) => p.text)
        .join(""),
    ).toBe(text);
    expect(mentionsIn(text, roster).ids).toEqual(["p"]);
  });
});
