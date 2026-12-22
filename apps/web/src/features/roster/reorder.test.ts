import { expect, it } from "vite-plus/test";

import { dropIndex, groupBounds, shiftFor } from "./reorder.ts";

it("finds the pinned and unpinned groups", () => {
  const pinned = [true, true, false, false, false];
  expect(groupBounds(pinned, 0)).toEqual({ start: 0, end: 2 });
  expect(groupBounds(pinned, 1)).toEqual({ start: 0, end: 2 });
  expect(groupBounds(pinned, 3)).toEqual({ start: 2, end: 5 });
  expect(groupBounds([false, false], 1)).toEqual({ start: 0, end: 2 });
});

it("lands where the dragged row's middle is", () => {
  const mids = [20, 60, 100, 140];
  expect(dropIndex(mids, 1, 60)).toBe(1); // not moved
  expect(dropIndex(mids, 1, 79)).toBe(1); // not yet past the next row's middle
  expect(dropIndex(mids, 1, 101)).toBe(2);
  expect(dropIndex(mids, 1, 500)).toBe(3);
  expect(dropIndex(mids, 2, 39)).toBe(1);
  expect(dropIndex(mids, 2, -50)).toBe(0);
  // Dragged exactly onto the ends (where Sidebar clamps the drag) still lands there.
  expect(dropIndex(mids, 0, 140)).toBe(3);
  expect(dropIndex(mids, 3, 20)).toBe(0);
  expect(dropIndex(mids, 1, 100)).toBe(2);
  expect(dropIndex(mids, 2, 60)).toBe(1);
});

it("slides the rows the held one passed", () => {
  // Row 1 dragged down to 3: rows 2 and 3 move up a row.
  expect([0, 2, 3].map((i) => shiftFor(i, 1, 3, 40))).toEqual([0, -40, -40]);
  // Row 3 dragged up to 1: rows 1 and 2 move down a row.
  expect([0, 1, 2].map((i) => shiftFor(i, 3, 1, 40))).toEqual([0, 40, 40]);
  expect([0, 2].map((i) => shiftFor(i, 1, 1, 40))).toEqual([0, 0]);
});
