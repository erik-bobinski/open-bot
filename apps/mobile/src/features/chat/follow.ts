/**
 * Whether a chat keeps going to its newest message. Offsets are from the newest message (the list is
 * upside down).
 */
export interface Follow {
  readonly following: boolean;
  readonly offset: number;
  /** The furthest it has been from the oldest message, since it was last at the newest. */
  readonly furthest: number;
}

export const AT_NEWEST: Follow = { following: true, offset: 0, furthest: 0 };

/** This close to the newest message counts as being at it. */
const NEAR = 48;
/** How far up is someone scrolling: iOS reports a scroll of its own a few points out of order. */
const SLACK = 24;

/**
 * After the list has moved: only someone scrolling up ends it. A new row also puts the newest message
 * further away, until the list has caught up, but it leaves the distance to the oldest one alone.
 */
export const scrolled = (was: Follow, offset: number, height: number): Follow => {
  const fromOldest = height - offset;
  // At the newest message the height changes without a word, so there's nothing to compare with.
  if (offset <= NEAR || was.offset <= NEAR)
    return { following: was.following || offset <= NEAR, offset, furthest: fromOldest };
  const furthest = Math.max(was.furthest, fromOldest);
  return { following: was.following && fromOldest >= furthest - SLACK, offset, furthest };
};

/**
 * For the list. When a row lands, iOS and Android hold what's on screen in place, and scroll down to
 * the row if the list was closer than the threshold. That can't be a distance: when a second row lands
 * during that scroll, the list is still far away, and it stopped short by the height of that row.
 */
export const holdPosition = (following: boolean) => ({
  minIndexForVisible: 0,
  ...(following ? { autoscrollToTopThreshold: 1_000_000 } : {}),
});
