import { expect, it, vi } from "vite-plus/test";

import { navigationInput } from "./navigation.ts";

it("pairs a mouse release with its desktop command, in either order", () => {
  const go = vi.fn();
  const press = navigationInput(go);
  press("back", "mouse");
  press("back", "command");
  press("back", "command");
  press("back", "mouse");
  press("forward", "mouse");
  press("forward", "mouse");
  expect(go.mock.calls.flat()).toEqual(["back", "back", "forward", "forward"]);
});

it("keeps opposite directions and independent commands", () => {
  vi.useFakeTimers();
  try {
    const go = vi.fn();
    const press = navigationInput(go);
    press("back", "command");
    press("forward", "mouse");
    vi.advanceTimersByTime(500);
    press("forward", "command");
    press("forward", "command");
    expect(go.mock.calls.flat()).toEqual(["back", "forward", "forward", "forward"]);
  } finally {
    vi.useRealTimers();
  }
});
