import { describe, expect, it } from "vite-plus/test";

import { closing } from "./closing.ts";

describe("closing a desktop", () => {
  /** A desktop with a browser on it, which does what it's told when we say so. */
  const desktop = (state: { windows: number[]; lock: number | null; alive: boolean }) => {
    const closed: number[] = [];
    const done = closing({
      windows: () => state.windows,
      close: (window) => closed.push(window),
      browser: () => state.lock,
      alive: () => state.alive,
    });
    return { closed, done, state };
  };

  it("closes a window that only opens now, once", () => {
    const { closed, done, state } = desktop({ windows: [], lock: 7, alive: true });
    expect(done()).toBe(false); // the browser is starting: nothing to close yet
    state.windows = [41];
    expect(done()).toBe(false);
    expect(done()).toBe(false);
    expect(closed).toEqual([41]);
  });

  it("isn't done while a browser that let go of its lock still writes", () => {
    const { done, state } = desktop({ windows: [41], lock: 7, alive: true });
    done();
    Object.assign(state, { windows: [], lock: null });
    expect(done()).toBe(false);
    state.alive = false;
    expect(done()).toBe(true);
  });

  it("is done at once with nothing open", () => {
    expect(desktop({ windows: [], lock: null, alive: false }).done()).toBe(true);
  });
});
