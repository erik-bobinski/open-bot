import { describe, expect, it } from "vite-plus/test";

import { PHRASE_MS, phraseStep, PLAIN, type Work, WITTY, wittyPhrase } from "./phrases.ts";

const works = Object.keys(PLAIN) as Work[];

describe("witty status lines", () => {
  it("shows every line of the pool before one comes back", () => {
    for (const work of works.filter((w) => WITTY[w].length)) {
      const shown = WITTY[work].map((_, step) => wittyPhrase(work, "turn-1", step));
      expect(new Set(shown)).toEqual(new Set(WITTY[work]));
      expect(wittyPhrase(work, "turn-1", WITTY[work].length)).toBe(shown[0]);
    }
  });

  it("differs from turn to turn, and is the same wherever a turn shows", () => {
    const first = Array.from({ length: 40 }, (_, i) => wittyPhrase("thinking", `turn-${i}`, 0));
    expect(new Set(first).size).toBeGreaterThan(12);
    expect(wittyPhrase("thinking", "turn-7", 0)).toBe(first[7]);
  });

  it("says plainly what needs the user", () => {
    expect(wittyPhrase("secret", "turn-1", 5)).toBe("Waiting for you");
  });

  it("fits a phone, in one style", () => {
    for (const line of works.flatMap((w) => WITTY[w])) {
      expect(line.length, line).toBeLessThanOrEqual(34);
      expect(line, "starts with a capital, and the dots come later").toMatch(/^[A-Z].*[^.…]$/);
    }
    const all = works.flatMap((w) => WITTY[w]);
    expect(new Set(all).size).toBe(all.length);
  });

  it("moves on every few seconds, and never runs backwards when clocks disagree", () => {
    expect(phraseStep(1000, 1000 + PHRASE_MS - 1)).toBe(0);
    expect(phraseStep(1000, 1000 + PHRASE_MS)).toBe(1);
    expect(phraseStep(9000, 1000)).toBe(0);
  });
});
