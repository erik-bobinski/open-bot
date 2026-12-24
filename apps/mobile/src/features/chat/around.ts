/**
 * A chat opened at an old message. A list can't jump to rows it hasn't laid out, and laying out all
 * the newer ones first takes seconds. So the newest ones are left out: it starts a little after the
 * message, and the rest comes back while scrolling down to it.
 */
const AFTER = 12;
/**
 * How many come back at once: as many as the list always draws right away, its first ones. Any more
 * would only have a guessed height until they're near, and each better guess moves what's on screen.
 */
export const DRAWN = 20;
/** This close to the end of the list, the next ones: a flick covers it before they're there. */
const CLOSE = 5000;
/** How long the list takes to draw around where it is, after a jump or after rows came in. */
const SETTLES = 200;
/** It should have moved over for them by now. It hasn't, so there's nothing to wait for. */
const LOST = 1000;

interface Keyed {
  readonly key: string;
}

/** The newest row to show to open at `index` (rows are newest first); null when all of them can be. */
export const newestAround = (rows: ReadonlyArray<Keyed>, index: number): string | null =>
  index > AFTER ? rows[index - AFTER]!.key : null;

/** The newest row to show after scrolling down to `newest`; null once all of them are. */
export const newestAfter = (rows: ReadonlyArray<Keyed>, newest: string): string | null => {
  const at = rows.findIndex((row) => row.key === newest);
  return at > DRAWN ? rows[at - DRAWN]!.key : null;
};

/**
 * When the next ones may come in: one lot at a time, and only once the list has moved over for the
 * last and drawn what's around it. Sooner, and the row it holds on to has just been taken away to be
 * drawn again: it stays where it was, and shows something else.
 */
export interface Coming {
  readonly offset: number;
  /** Since when it has been still, but for someone scrolling; null: rows are on their way. */
  readonly settledAt: number | null;
  readonly askedAt: number;
}

export const coming = (now: number): Coming => ({ offset: 0, settledAt: now, askedAt: now });

/** The list moved. Going up all at once, towards what's older, is it moving over for new rows. */
export const moved = (was: Coming, offset: number, now: number): Coming => ({
  ...was,
  offset,
  settledAt: was.settledAt === null && offset > was.offset ? now : was.settledAt,
});

/** Null: not yet. Otherwise it's time for the next ones, and this is what comes of asking. */
export const askForNewer = (was: Coming, now: number): Coming | null => {
  const ready = was.settledAt === null ? now - was.askedAt > LOST : now - was.settledAt >= SETTLES;
  return ready && was.offset < CLOSE ? { ...was, settledAt: null, askedAt: now } : null;
};

/** Longer than any phone takes to bring in what's close to the message. */
const OPENING = 5000;

/**
 * Whether the message that was found belongs in the middle of the screen: while newer rows come in, and
 * until someone scrolls. A slow phone hasn't drawn the rows there yet when the next ones land, and holds
 * on to another, so the list's own place isn't enough.
 */
export const keepsFound = (openedAt: number | null, touched: boolean, now: number): boolean =>
  openedAt !== null && !touched && now - openedAt < OPENING;

/** The rows from `newest` on, or all of them when it's null, or gone. */
export const rowsFrom = <T extends Keyed>(rows: ReadonlyArray<T>, newest: string | null) =>
  newest === null
    ? rows
    : rows.slice(
        Math.max(
          0,
          rows.findIndex((row) => row.key === newest),
        ),
      );
