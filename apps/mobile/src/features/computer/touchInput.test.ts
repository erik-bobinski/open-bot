import type { InputAction } from "@open-bot/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  diffSentinel,
  IDLE,
  isHolding,
  keyAction,
  NO_MODS,
  SENTINEL,
  step,
  textActions,
  toDisplay,
  TOUCH,
  type GestureEvent,
  type GestureState,
  type PointMapper,
  type TouchPt,
} from "./touchInput.ts";

// A 1000×500 picture drawn at (0, 100), half size, of a 2000×1000 display.
const rect = { left: 0, top: 100, width: 1000, height: 500 };
const surface = { display: "DP-1", width: 2000, height: 1000 };
const map: PointMapper = (p, clamp) => toDisplay(p, rect, surface, clamp);

const pt = (id: number, x: number, y: number): TouchPt => ({ id, x, y });

/** Runs a gesture and returns every action it produced. */
function run(events: ReadonlyArray<GestureEvent>): {
  state: GestureState;
  actions: InputAction[];
} {
  let state: GestureState = IDLE;
  const actions: InputAction[] = [];
  for (const e of events) {
    const r = step(state, e, map);
    state = r.state;
    actions.push(...r.actions);
  }
  return { state, actions };
}

const down = (t: number, touches: TouchPt[], changed = touches.slice(-1)): GestureEvent => ({
  type: "down",
  t,
  touches,
  changed,
});
const move = (t: number, touches: TouchPt[]): GestureEvent => ({
  type: "move",
  t,
  touches,
  changed: touches,
});
const up = (t: number, touches: TouchPt[], changed: TouchPt[]): GestureEvent => ({
  type: "up",
  t,
  touches,
  changed,
});

describe("toDisplay", () => {
  it("scales page points into the display's space", () => {
    expect(toDisplay({ x: 500, y: 350 }, rect, surface)).toEqual({
      display: "DP-1",
      x: 1000,
      y: 500,
    });
    expect(toDisplay({ x: 0, y: 100 }, rect, surface)).toEqual({ display: "DP-1", x: 0, y: 0 });
  });

  it("clamps to the last pixel, or rejects outside points when not clamping", () => {
    expect(toDisplay({ x: 1200, y: 700 }, rect, surface)).toEqual({
      display: "DP-1",
      x: 1999,
      y: 999,
    });
    expect(toDisplay({ x: 500, y: 50 }, rect, surface, false)).toBeNull();
    expect(toDisplay({ x: 1, y: 1 }, { ...rect, width: 0 }, surface)).toBeNull();
  });
});

describe("gestures", () => {
  it("tap → left click where the finger went down", () => {
    const { state, actions } = run([down(0, [pt(1, 100, 200)]), up(80, [], [pt(1, 102, 201)])]);
    expect(actions).toEqual([
      { _tag: "Click", display: "DP-1", x: 200, y: 200, button: "left", double: false },
    ]);
    expect(state).toEqual(IDLE);
  });

  it("small jitter is still a tap", () => {
    const { actions } = run([
      down(0, [pt(1, 100, 200)]),
      move(20, [pt(1, 100 + TOUCH.slop - 1, 200)]),
      up(60, [], [pt(1, 100 + TOUCH.slop - 1, 200)]),
    ]);
    expect(actions.map((a) => a._tag)).toEqual(["Click"]);
  });

  it("drag → button down at the start, moves, button up at the end", () => {
    const { state, actions } = run([
      down(0, [pt(1, 100, 200)]),
      move(16, [pt(1, 150, 200)]),
      move(32, [pt(1, 150, 200)]), // no change: no duplicate move
      move(48, [pt(1, 200, 250)]),
      up(64, [], [pt(1, 210, 250)]),
    ]);
    expect(actions).toEqual([
      { _tag: "Button", display: "DP-1", x: 200, y: 200, button: "left", down: true },
      { _tag: "Move", display: "DP-1", x: 300, y: 200 },
      { _tag: "Move", display: "DP-1", x: 400, y: 300 },
      { _tag: "Move", display: "DP-1", x: 420, y: 300 },
      { _tag: "Button", display: "DP-1", x: 420, y: 300, button: "left", down: false },
    ]);
    expect(state).toEqual(IDLE);
  });

  it("a drag that leaves the picture sticks to its edge", () => {
    const { actions } = run([
      down(0, [pt(1, 100, 200)]),
      move(16, [pt(1, 100, 900)]),
      up(32, [], [pt(1, 100, 900)]),
    ]);
    expect(actions.at(-1)).toEqual({
      _tag: "Button",
      display: "DP-1",
      x: 200,
      y: 999,
      button: "left",
      down: false,
    });
  });

  it("cancel mid-drag releases the button", () => {
    let r = step(IDLE, down(0, [pt(1, 100, 200)]), map);
    r = step(r.state, move(16, [pt(1, 300, 200)]), map);
    expect(isHolding(r.state)).toBe(true);
    r = step(r.state, { type: "cancel", t: 20, touches: [], changed: [pt(1, 300, 200)] }, map);
    expect(r.actions).toEqual([
      { _tag: "Button", display: "DP-1", x: 600, y: 200, button: "left", down: false },
    ]);
    expect(isHolding(r.state)).toBe(false);
  });

  it("long press → right click once, then nothing until the finger lifts", () => {
    const first = step(IDLE, down(0, [pt(1, 100, 200)]), map);
    expect(first.tickInMs).toBe(TOUCH.longPressMs);
    expect(step(first.state, { type: "tick", t: 100 }, map).actions).toEqual([]);
    const held = step(first.state, { type: "tick", t: TOUCH.longPressMs }, map);
    expect(held.actions).toEqual([
      { _tag: "Click", display: "DP-1", x: 200, y: 200, button: "right", double: false },
    ]);
    const lifted = step(held.state, up(900, [], [pt(1, 100, 200)]), map);
    expect(lifted.actions).toEqual([]);
    expect(lifted.state).toEqual(IDLE);
  });

  it("a late lift without a tick still counts as a long press", () => {
    const { actions } = run([down(0, [pt(1, 100, 200)]), up(800, [], [pt(1, 100, 200)])]);
    expect(actions).toEqual([
      { _tag: "Click", display: "DP-1", x: 200, y: 200, button: "right", double: false },
    ]);
  });

  it("two-finger drag scrolls (fingers up = scroll down) at the fingers' midpoint", () => {
    const a = pt(1, 400, 400);
    const b = pt(2, 600, 400);
    const shift = (dy: number) => [pt(1, 400, 400 + dy), pt(2, 600, 400 + dy)];
    const { actions } = run([
      down(0, [a]),
      down(10, [a, b]),
      move(30, shift(-TOUCH.linePx * 2)),
      move(50, shift(-TOUCH.linePx * 3)),
      move(70, shift(-TOUCH.linePx * 1)),
      up(90, [pt(2, 600, 400)], [pt(1, 400, 400)]),
      up(95, [], [pt(2, 600, 400)]),
    ]);
    const scrolls = actions.filter((x) => x._tag === "Scroll");
    expect(actions.length).toBe(scrolls.length);
    expect(scrolls.map((s) => s.dy)).toEqual([2, 1, -2]);
    expect(scrolls[0]).toMatchObject({ display: "DP-1", x: 1000 });
  });

  it("two-finger tap → right click", () => {
    const a = pt(1, 400, 400);
    const b = pt(2, 600, 400);
    const { actions, state } = run([down(0, [a, b]), up(120, [b], [a]), up(130, [], [b])]);
    expect(actions).toEqual([
      { _tag: "Click", display: "DP-1", x: 1000, y: 600, button: "right", double: false },
    ]);
    expect(state).toEqual(IDLE);
  });

  it("ignores gestures that start outside the picture", () => {
    const { actions, state } = run([
      down(0, [pt(1, 500, 20)]),
      move(16, [pt(1, 500, 300)]),
      up(30, [], [pt(1, 500, 300)]),
    ]);
    expect(actions).toEqual([]);
    expect(state).toEqual(IDLE);
  });

  it("ignores a two-finger gesture in the letterbox", () => {
    const a = pt(1, 400, 20);
    const b = pt(2, 600, 20);
    const { actions } = run([down(0, [a, b]), up(100, [a], [b]), up(110, [], [a])]);
    expect(actions).toEqual([]);
  });

  it("releases a drag when the end event omits its last location", () => {
    const { state, actions } = run([
      down(0, [pt(1, 100, 200)]),
      move(16, [pt(1, 150, 200)]),
      up(32, [], []),
    ]);
    expect(actions.at(-1)).toEqual({
      _tag: "Button",
      display: "DP-1",
      x: 300,
      y: 200,
      button: "left",
      down: false,
    });
    expect(state).toEqual(IDLE);
  });
});

describe("keyboard", () => {
  it("types plain text as-is", () => {
    expect(textActions("Hi there!", NO_MODS)).toEqual([{ _tag: "Type", text: "Hi there!" }]);
    expect(textActions("", NO_MODS)).toEqual([]);
  });

  it("turns armed modifiers into chords like a physical keyboard", () => {
    expect(textActions("c", { ...NO_MODS, ctrl: true })).toEqual([
      { _tag: "Key", combo: "ctrl+c" },
    ]);
    expect(textActions("T", { ...NO_MODS, ctrl: true })).toEqual([
      { _tag: "Key", combo: "ctrl+shift+t" },
    ]);
    expect(textActions("-", { ...NO_MODS, alt: true })).toEqual([
      { _tag: "Key", combo: "alt+minus" },
    ]);
    expect(textActions("1", { ...NO_MODS, super: true })).toEqual([
      { _tag: "Key", combo: "super+1" },
    ]);
    expect(textActions(" ", { ...NO_MODS, super: true })).toEqual([
      { _tag: "Key", combo: "super+space" },
    ]);
  });

  it("maps accessory keys to xkb keysyms", () => {
    expect(keyAction("Escape", NO_MODS)).toEqual({ _tag: "Key", combo: "Escape" });
    expect(keyAction("Enter", NO_MODS)).toEqual({ _tag: "Key", combo: "Return" });
    expect(keyAction("Backspace", NO_MODS)).toEqual({ _tag: "Key", combo: "BackSpace" });
    expect(keyAction("ArrowLeft", { ...NO_MODS, alt: true })).toEqual({
      _tag: "Key",
      combo: "alt+Left",
    });
    expect(keyAction("Tab", { ctrl: true, alt: false, super: true })).toEqual({
      _tag: "Key",
      combo: "ctrl+super+Tab",
    });
  });

  it("reads typing and deletes from the sentinel field", () => {
    expect(diffSentinel(`${SENTINEL}abc`)).toEqual({ typed: "abc", backspaces: 0 });
    expect(diffSentinel("")).toEqual({ typed: "", backspaces: 1 });
    expect(diffSentinel("Hello")).toEqual({ typed: "Hello", backspaces: 0 });
  });
});
