/** Where the main window was, for the next launch. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface Place extends Box {
  readonly maximized: boolean;
}

/** How much of the window's top edge has to be on a screen to get hold of it. */
const GRIP = { width: 120, height: 30 };

export const parsePlace = (text: string): Place | null => {
  try {
    const { x, y, width, height, maximized } = JSON.parse(text) as Record<string, unknown>;
    const box = [x, y, width, height];
    if (!box.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
    return { ...({ x, y, width, height } as Box), maximized: maximized === true };
  } catch {
    return null;
  }
};

/**
 * The saved place, if the window can still be reached there: the screen it was on may be gone, or
 * smaller. `screens` are the parts of each screen that windows can use.
 */
export const placeOn = (saved: Place | null, screens: ReadonlyArray<Box>): Place | null => {
  if (!saved) return null;
  const reachable = screens.some((screen) => {
    const across =
      Math.min(saved.x + saved.width, screen.x + screen.width) - Math.max(saved.x, screen.x);
    const below = screen.y + screen.height - saved.y;
    return across >= GRIP.width && below >= GRIP.height && saved.y >= screen.y - GRIP.height;
  });
  return reachable ? saved : null;
};
