/** Where a message's menu goes: the lifted bubble, the reactions over it and the menu under it. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const GAP = 12;
const EDGE = 16;
/** How much the bubble grows, where there's room. */
const LIFT = 1.06;
/** With less than this left for the bubble (a phone on its side), the menu goes beside it. */
const ROOM = 120;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

export function menuLayout({
  screen,
  insets,
  bubble,
  bar,
  menu,
  yours,
}: {
  screen: { readonly width: number; readonly height: number };
  insets: { readonly top: number; readonly bottom: number; readonly left: number; right: number };
  /** Where it is in the chat; partly off the screen, when it's long. */
  bubble: Box;
  /** The reactions, when it can have any. */
  bar: { readonly width: number; readonly height: number } | null;
  menu: { readonly width: number; readonly height: number };
  /** On the right. */
  yours: boolean;
}) {
  const left = insets.left + EDGE;
  const right = screen.width - insets.right - EDGE;
  const top = insets.top + 8;
  const bottom = screen.height - insets.bottom - 8;
  const start = top + (bar ? bar.height + GAP : 0);
  const under = bottom - start - GAP - menu.height;
  const beside = under < Math.min(ROOM, bubble.height);

  const width = right - left - (beside ? menu.width + GAP : 0);
  const scale = Math.min(LIFT, width / bubble.width);
  // A long message shows as much of itself as fits; the rest scrolls.
  const height = Math.min(bubble.height, (beside ? bottom - start : under) / scale);
  const tall = height * scale;
  const wide = bubble.width * scale;
  const x = yours
    ? clamp(bubble.x + bubble.width - wide, right - width, right - wide)
    : clamp(bubble.x, left, left + width - wide);
  const y = clamp(bubble.y, start, bottom - tall - (beside ? 0 : GAP + menu.height));
  const along = (item: number) => clamp(yours ? x + wide - item : x, left, right - item);

  return {
    /** Its size is before `scale`, which grows it from its top left. */
    bubble: { x, y, scale, height },
    /** How far into a long message what was on the screen starts. */
    skipped: clamp(y - bubble.y, 0, bubble.height - height),
    bar: bar ? { x: along(bar.width), y: y - GAP - bar.height } : null,
    menu: beside
      ? {
          x: yours ? x - GAP - menu.width : x + wide + GAP,
          y: clamp(y, top, Math.max(top, bottom - menu.height)),
          height: Math.min(menu.height, bottom - top),
        }
      : { x: along(menu.width), y: y + tall + GAP, height: menu.height },
  };
}
