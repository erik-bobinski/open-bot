/**
 * Index math for dragging a roster row. Pure so it can be tested without a DOM; Sidebar measures
 * the rows and feeds the numbers in.
 */

/**
 * The group (run of rows with the same pinned-ness) that row `index` belongs to, as [start, end).
 * A bot only moves within its group: pinned bots stay on top.
 */
export function groupBounds(pinned: readonly boolean[], index: number) {
  const mine = pinned[index];
  let start = index;
  let end = index + 1;
  while (start > 0 && pinned[start - 1] === mine) start--;
  while (end < pinned.length && pinned[end] === mine) end++;
  return { start, end };
}

/**
 * Where the dragged row would land: the number of other rows in its group that end up above it.
 * A row is passed once the dragged row's middle reaches that row's middle, from either side; the
 * drag is clamped to the group's first and last middles, so reaching (not crossing) is what lets
 * it land at either end. `mids` are the group's row middles (in order, including the dragged row
 * at `from`); the result is moveBot's toIndex.
 */
export function dropIndex(mids: readonly number[], from: number, center: number) {
  let to = 0;
  for (let i = 0; i < mids.length; i++) {
    const mid = mids[i] ?? 0;
    if (i < from ? mid < center : i > from && mid <= center) to++;
  }
  return to;
}

/**
 * How far row `i` of the group slides to open a gap at `to` while the row from `from` is held:
 * the rows it passed move one row (`size`) the other way.
 */
export function shiftFor(i: number, from: number, to: number, size: number) {
  if (from < to && i > from && i <= to) return -size;
  if (to < from && i >= to && i < from) return size;
  return 0;
}
