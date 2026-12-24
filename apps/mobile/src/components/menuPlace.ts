/** Where a menu goes that opens from something: under or over it, whole, and on the screen. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const GAP = 8;
const EDGE = 12;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

export function menuPlace({
  screen,
  insets,
  from,
  menu,
}: {
  screen: { readonly width: number; readonly height: number };
  insets: { readonly top: number; readonly bottom: number };
  /** What it opens from. */
  from: Box;
  menu: { readonly width: number; readonly height: number };
}) {
  const top = insets.top + EDGE;
  const bottom = screen.height - insets.bottom - EDGE;
  // What it opens from can be partly off the screen itself.
  const start = Math.max(top, from.y + from.height + GAP);
  const end = Math.min(bottom, from.y - GAP);
  const under = bottom - start;
  const over = end - top;
  // Under it, like any menu; over it where it only fits there, or fits more of it.
  const below = menu.height <= under || under >= over;
  // It scrolls when neither side has room for all of it.
  const height = Math.max(0, Math.min(menu.height, below ? under : over));
  // From the side it's on: a button on the right opens it to the left.
  const right = from.x + from.width / 2 > screen.width / 2;
  // A whole row is on neither side.
  const wide = from.width > screen.width / 2;
  const x = right && !wide ? from.x + from.width - menu.width : from.x;
  return {
    x: clamp(x, EDGE, Math.max(EDGE, screen.width - EDGE - menu.width)),
    y: below ? start : end - height,
    height,
    /** The corner it grows from. */
    corner: `${below ? "top" : "bottom"} ${right && !wide ? "right" : "left"}` as const,
  };
}
