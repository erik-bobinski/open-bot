import { describe, expect, it } from "vite-plus/test";

import {
  askForNewer,
  coming,
  keepsFound,
  moved,
  newestAfter,
  newestAround,
  rowsFrom,
} from "./around.ts";

/** Newest first, as the list has them. */
const rows = Array.from({ length: 200 }, (_, i) => ({ key: `row ${i}` }));

describe("a chat opened at an old message", () => {
  it("starts a little after it, so it's among the first rows laid out", () => {
    const shown = rowsFrom(rows, newestAround(rows, 150));
    expect(shown.findIndex((row) => row.key === "row 150")).toBe(12);
    expect(shown.at(-1)).toBe(rows.at(-1)); // and everything older is there
  });

  it("shows everything for a recent one", () => {
    expect(newestAround(rows, 12)).toBeNull();
    expect(rowsFrom(rows, null)).toBe(rows);
  });

  it("gets the newer ones back in steps, down to the newest", () => {
    let newest = newestAround(rows, 150);
    const steps: number[] = [];
    while (newest !== null) {
      steps.push(rowsFrom(rows, newest).length);
      newest = newestAfter(rows, newest);
    }
    expect(steps).toEqual([62, 82, 102, 122, 142, 162, 182]);
  });

  it("brings them in one lot at a time, once the last has settled", () => {
    let list = moved(coming(0), 320, 10);
    expect(askForNewer(list, 100)).toBeNull(); // it has only just opened
    list = askForNewer(list, 210)!;
    expect(askForNewer(list, 500)).toBeNull(); // still on their way
    list = moved(list, 310, 520); // a finger, scrolling down
    expect(askForNewer(list, 800)).toBeNull();
    list = moved(list, 1357, 820); // and now it has moved over for them
    expect(askForNewer(list, 900)).toBeNull();
    list = askForNewer(list, 1020)!;
    expect(list.settledAt).toBeNull();
    // Nothing came of it: it doesn't wait forever.
    expect(askForNewer(list, 2100)).not.toBeNull();
  });

  it("keeps the message in the middle while it's opening, but not from someone scrolling", () => {
    expect(keepsFound(null, false, 100)).toBe(false); // opened normally
    expect(keepsFound(0, false, 100)).toBe(true);
    expect(keepsFound(0, true, 100)).toBe(false);
    expect(keepsFound(0, false, 60_000)).toBe(false); // a reply, much later
  });

  it("leaves them out while there's plenty below", () => {
    const list = moved(coming(0), 6000, 10);
    expect(askForNewer(list, 5000)).toBeNull();
    expect(askForNewer(moved(list, 4900, 5010), 5010)).not.toBeNull();
  });

  it("keeps its place when a new message arrives, and doesn't go empty when its row is gone", () => {
    const newest = newestAround(rows, 150);
    const later = [{ key: "new" }, ...rows];
    expect(rowsFrom(later, newest)).toEqual(rowsFrom(rows, newest));
    expect(rowsFrom(rows, "gone")).toEqual(rows);
  });
});
