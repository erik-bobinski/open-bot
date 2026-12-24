/** A desktop that's closing, as far as its apps go. */
export interface Closing {
  /** The windows open now. */
  readonly windows: () => ReadonlyArray<number>;
  readonly close: (window: number) => void;
  /** The browser that has a profile open here: the process its lock names. */
  readonly browser: () => number | null;
  readonly alive: (pid: number) => boolean;
}

/**
 * Closes the apps' windows; asked again and again, it says when the apps are done and their screen can
 * go. A browser that loses it earlier crashes, and what was just signed in to may be lost.
 */
export const closing = ({ windows, close, browser, alive }: Closing) => {
  const asked = new Set<number>();
  const browsers = new Set<number>();
  return (): boolean => {
    const open = windows();
    // Not only the ones there are at first: a browser that was still starting opens its window now.
    for (const window of open)
      if (!asked.has(window)) {
        asked.add(window);
        close(window);
      }
    // It lets go of its lock before it has written everything down. It's done when it's gone.
    const pid = browser();
    if (pid !== null) browsers.add(pid);
    return open.length === 0 && ![...browsers].some(alive);
  };
};
