import { describe, expect, it } from "vite-plus/test";

import { columnWidth } from "./columns.ts";

const cell = (value: string, type = "text") => ({
  type: "tableCell",
  children: [{ type, value }],
});

describe("columnWidth", () => {
  // Widths measured on a Mac with the system font: 14 pt semibold, and Menlo at 13.8 for code.
  it.each([
    ["Count", 40.7],
    ["Gamma", 51.4],
    ["Status", 43.7],
    ["1,024", 37.2],
    ["Mmmmm", 62.7],
    ["WWW", 41.3],
    ["WARNING", 67.5],
    ["In progress", 75.9],
    ["2026-12-22", 81.5],
    ["$1,299.00", 68.2],
    ["Übergröße", 72.5],
    ["漢字", 27.8],
    ["🎉🎉", 40],
  ])("fits %s on one line", (text, measured) => {
    const width = columnWidth([cell("a"), cell(text)]);
    expect(width).toBeGreaterThanOrEqual(measured + 17);
    // …without leaving half the column empty.
    expect(width).toBeLessThan(Math.max(57, measured * 1.35 + 17));
  });

  it("fits code, and a bot's picture beside its name", () => {
    expect(columnWidth([cell("skipped", "inlineCode")])).toBeGreaterThanOrEqual(58.2 + 17);
    const bots = [{ id: "1", name: "Bob" }];
    expect(columnWidth([cell("@Bob")], 1, bots)).toBeGreaterThanOrEqual(26.5 + 20 + 17);
  });

  it("grows with the text size, and wraps what's long", () => {
    expect(columnWidth([cell("Gamma")], 2)).toBeGreaterThanOrEqual(51.4 * 2 + 17);
    expect(columnWidth([cell("a much longer note that needs more room than the rest")])).toBe(260);
    expect(columnWidth([undefined])).toBe(56);
  });
});
