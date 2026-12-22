import { keyIntent } from "@open-bot/client/lib/keymap";
import type { InputAction } from "@open-bot/contracts";

/**
 * Touch → `computer.input`, the phone's version of web's pointer/wheel/keyboard forwarding.
 * Pure: the screen page reports touches with the picture's on-screen rect, this maps them.
 *
 *   tap               → left click
 *   drag              → left button down, moves, up (select text, move windows, drag files)
 *   long-press        → right click
 *   two-finger drag   → scroll (content follows the fingers)
 *   two-finger tap    → right click
 */

/** Where the picture is drawn, in the page's CSS pixels (after fit / zoom / pan). */
export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The remote display's logical coordinate space (what `computer.input` expects). */
export interface Surface {
  readonly display: string;
  readonly width: number;
  readonly height: number;
}

export interface DisplayPoint {
  readonly display: string;
  readonly x: number;
  readonly y: number;
}

export interface Pt {
  readonly x: number;
  readonly y: number;
}

export interface TouchPt extends Pt {
  readonly id: number;
}

/**
 * Page point → display-local pixels. With `clamp` off, points outside the picture map to null
 * (a gesture that starts on the letterbox isn't sent); with it on they stick to the edge (drags).
 */
export function toDisplay(p: Pt, rect: Rect, surface: Surface, clamp = true): DisplayPoint | null {
  if (rect.width <= 0 || rect.height <= 0 || surface.width <= 0 || surface.height <= 0) return null;
  const fx = (p.x - rect.left) / rect.width;
  const fy = (p.y - rect.top) / rect.height;
  if (!clamp && (fx < 0 || fx > 1 || fy < 0 || fy > 1)) return null;
  const x = Math.round(fx * surface.width);
  const y = Math.round(fy * surface.height);
  return {
    display: surface.display,
    x: Math.min(surface.width - 1, Math.max(0, x)),
    y: Math.min(surface.height - 1, Math.max(0, y)),
  };
}

export const TOUCH = {
  /** Movement (CSS px) before a press becomes a drag / a two-finger tap becomes a scroll. */
  slop: 10,
  longPressMs: 500,
  /** Longest two-finger touch that still counts as a tap. */
  twoFingerTapMs: 350,
  /** Finger travel per scrolled line. */
  linePx: 18,
} as const;

export type GestureEvent =
  | {
      readonly type: "down" | "move" | "up" | "cancel";
      readonly t: number;
      /** Fingers still on the glass after this event. */
      readonly touches: ReadonlyArray<TouchPt>;
      /** The fingers this event is about (where they lifted, for "up"). */
      readonly changed: ReadonlyArray<TouchPt>;
    }
  /** Timer callback: lets a held, motionless press turn into a right click. */
  | { readonly type: "tick"; readonly t: number };

export type GestureState =
  | { readonly kind: "idle" }
  | { readonly kind: "press"; readonly id: number; readonly start: Pt; readonly t0: number }
  | { readonly kind: "drag"; readonly id: number; readonly last: DisplayPoint }
  | {
      readonly kind: "scroll";
      readonly t0: number;
      readonly start: Pt;
      readonly last: Pt;
      readonly acc: number;
      readonly moved: boolean;
    }
  /** Gesture finished (or ignored); swallow everything until every finger is up. */
  | { readonly kind: "wait" };

export const IDLE: GestureState = { kind: "idle" };

export interface GestureStep {
  readonly state: GestureState;
  readonly actions: ReadonlyArray<InputAction>;
  /** Call `step` again with a "tick" after this many ms (long-press detection). */
  readonly tickInMs?: number;
}

export type PointMapper = (p: Pt, clamp: boolean) => DisplayPoint | null;

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const centroid = (ts: ReadonlyArray<Pt>): Pt => ({
  x: ts.reduce((s, t) => s + t.x, 0) / ts.length,
  y: ts.reduce((s, t) => s + t.y, 0) / ts.length,
});
const same = (a: DisplayPoint, b: DisplayPoint) =>
  a.display === b.display && a.x === b.x && a.y === b.y;

const click = (p: DisplayPoint, button: "left" | "right"): InputAction => ({
  _tag: "Click",
  ...p,
  button,
  double: false,
});

const settle = (touches: ReadonlyArray<TouchPt>): GestureState => (touches.length ? WAIT : IDLE);
const WAIT: GestureState = { kind: "wait" };

function startScroll(touches: ReadonlyArray<TouchPt>, t: number, map: PointMapper): GestureState {
  const c = centroid(touches);
  if (!map(c, false)) return WAIT;
  return { kind: "scroll", t0: t, start: c, last: c, acc: 0, moved: false };
}

/** One step of the gesture recogniser. */
export function step(state: GestureState, e: GestureEvent, map: PointMapper): GestureStep {
  const none = (next: GestureState): GestureStep => ({ state: next, actions: [] });

  if (e.type === "tick") {
    if (state.kind !== "press") return none(state);
    const remaining = TOUCH.longPressMs - (e.t - state.t0);
    if (remaining > 0) return { ...none(state), tickInMs: remaining };
    const p = map(state.start, true);
    return { state: WAIT, actions: p ? [click(p, "right")] : [] };
  }

  if (e.type === "cancel") {
    if (state.kind === "drag")
      return {
        state: settle(e.touches),
        actions: [{ _tag: "Button", ...state.last, button: "left", down: false }],
      };
    return none(settle(e.touches));
  }

  switch (state.kind) {
    case "idle":
    case "wait": {
      if (e.type !== "down") return none(e.touches.length ? state : IDLE);
      if (state.kind === "wait") return none(state);
      if (e.touches.length >= 2) return none(startScroll(e.touches, e.t, map));
      const first = e.touches[0];
      if (!first || !map(first, false)) return none(WAIT);
      return {
        state: { kind: "press", id: first.id, start: { x: first.x, y: first.y }, t0: e.t },
        actions: [],
        tickInMs: TOUCH.longPressMs,
      };
    }

    case "press": {
      if (e.type === "down") {
        return none(e.touches.length >= 2 ? startScroll(e.touches, e.t, map) : state);
      }
      if (e.type === "move") {
        const p = e.touches.find((t) => t.id === state.id);
        if (!p || dist(p, state.start) <= TOUCH.slop) return none(state);
        const from = map(state.start, true);
        const to = map(p, true);
        if (!from || !to) return none(WAIT);
        const actions: InputAction[] = [{ _tag: "Button", ...from, button: "left", down: true }];
        if (!same(from, to)) actions.push({ _tag: "Move", ...to });
        return { state: { kind: "drag", id: state.id, last: to }, actions };
      }
      // up
      if (e.touches.some((t) => t.id === state.id)) return none(state);
      const p = map(state.start, true);
      const button = e.t - state.t0 >= TOUCH.longPressMs ? "right" : "left";
      return { state: settle(e.touches), actions: p ? [click(p, button)] : [] };
    }

    case "drag": {
      const lifted = e.type === "up" && !e.touches.some((t) => t.id === state.id);
      const finger = lifted
        ? e.changed.find((t) => t.id === state.id)
        : e.touches.find((t) => t.id === state.id);
      if (e.type === "down" || (!finger && !lifted)) return none(state);
      const to = (finger && map(finger, true)) || state.last;
      const actions: InputAction[] = [];
      if (!same(to, state.last)) actions.push({ _tag: "Move", ...to });
      if (lifted) {
        actions.push({ _tag: "Button", ...to, button: "left", down: false });
        return { state: settle(e.touches), actions };
      }
      return { state: { ...state, last: to }, actions };
    }

    case "scroll": {
      if (e.type === "down") return none(state);
      if (e.type === "up") {
        if (e.touches.length >= 2) return none(state);
        const tap = !state.moved && e.t - state.t0 <= TOUCH.twoFingerTapMs;
        const p = tap ? map(state.start, true) : null;
        return { state: settle(e.touches), actions: p ? [click(p, "right")] : [] };
      }
      if (e.touches.length < 2) return none(state);
      const c = centroid(e.touches);
      const moved = state.moved || dist(c, state.start) > TOUCH.slop;
      // Fingers moving up scroll the page down, so the content follows them.
      let acc = state.acc + (state.last.y - c.y) / TOUCH.linePx;
      const lines = Math.trunc(acc);
      acc -= lines;
      const next: GestureState = { ...state, last: c, acc, moved };
      if (lines === 0 || !moved) return none(moved ? next : { ...next, acc: 0 });
      const at = map(c, true);
      return {
        state: next,
        actions: [
          {
            _tag: "Scroll",
            dy: lines,
            display: at?.display ?? null,
            x: at?.x ?? null,
            y: at?.y ?? null,
          },
        ],
      };
    }
  }
}

/** Something is held down on the remote (a drag in progress) and must be released. */
export const isHolding = (state: GestureState): boolean => state.kind === "drag";

// ── keyboard ─────────────────────────────────────────────────────────────────

export interface Mods {
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly super: boolean;
}

export const NO_MODS: Mods = { ctrl: false, alt: false, super: false };

const hasMods = (m: Mods) => m.ctrl || m.alt || m.super;

/** Printable character → the `KeyboardEvent.code` a US keyboard would report (for chords). */
const PUNCT_CODE: Record<string, string> = {
  "-": "Minus",
  "=": "Equal",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  ";": "Semicolon",
  "'": "Quote",
  "`": "Backquote",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  " ": "Space",
};

function codeFor(ch: string): string {
  if (/^[a-z]$/i.test(ch)) return `Key${ch.toUpperCase()}`;
  if (/^\d$/.test(ch)) return `Digit${ch}`;
  return PUNCT_CODE[ch] ?? "";
}

/**
 * Text from the on-screen keyboard. Plain text is typed as-is (like web's paste / printable
 * keys); with Ctrl / Alt / Super armed, each character becomes a chord such as "ctrl+c",
 * using web's keymap so the combos match a physical keyboard.
 */
export function textActions(text: string, mods: Mods): ReadonlyArray<InputAction> {
  if (!text) return [];
  if (!hasMods(mods)) return [{ _tag: "Type", text }];
  const out: InputAction[] = [];
  for (const ch of text) {
    if (ch === "\n") {
      out.push(keyAction("Enter", mods));
      continue;
    }
    const intent = keyIntent({
      key: ch,
      code: codeFor(ch),
      ctrlKey: mods.ctrl,
      altKey: mods.alt,
      metaKey: mods.super,
      shiftKey: /^[A-Z]$/.test(ch),
    });
    if (intent?.kind === "key") out.push({ _tag: "Key", combo: intent.combo });
    else if (intent) out.push({ _tag: "Type", text: intent.text });
  }
  return out;
}

/** Keys on the accessory row (and the keyboard's return / delete). DOM `KeyboardEvent.key` names. */
export type SpecialKey =
  | "Escape"
  | "Tab"
  | "Enter"
  | "Backspace"
  | "Delete"
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Home"
  | "End"
  | "PageUp"
  | "PageDown";

export function keyAction(key: SpecialKey, mods: Mods): InputAction {
  const intent = keyIntent({
    key,
    code: "",
    ctrlKey: mods.ctrl,
    altKey: mods.alt,
    metaKey: mods.super,
    shiftKey: false,
  });
  // Every SpecialKey has a keysym in the keymap, so this is always a combo.
  return { _tag: "Key", combo: intent?.kind === "key" ? intent.combo : key };
}

/**
 * The hidden text field keeps one sentinel character so iOS always reports a deletion.
 * New value → what was typed (or that Backspace was pressed).
 */
export const SENTINEL = "​";

export function diffSentinel(next: string): { typed: string; backspaces: number } {
  if (next.startsWith(SENTINEL)) return { typed: next.slice(SENTINEL.length), backspaces: 0 };
  if (next === "") return { typed: "", backspaces: 1 };
  // Autocorrect / text replacement rewrote the field: type what's there now.
  return { typed: next.replaceAll(SENTINEL, ""), backspaces: 0 };
}
