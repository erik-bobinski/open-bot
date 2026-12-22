import { EVDEV, OTHER_KEYS, PRINTING_KEYS } from "@open-bot/contracts/keyboard";

/** DOM `KeyboardEvent.key` → xkb keysym name, for keys that aren't plain printable text. */
const SPECIAL: Record<string, string> = {
  Enter: "Return",
  Backspace: "BackSpace",
  Escape: "Escape",
  Tab: "Tab",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "Page_Up",
  PageDown: "Page_Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  " ": "space",
  CapsLock: "Caps_Lock",
  PrintScreen: "Print",
  Pause: "Pause",
  ContextMenu: "Menu",
  AudioVolumeUp: "XF86AudioRaiseVolume",
  AudioVolumeDown: "XF86AudioLowerVolume",
  AudioVolumeMute: "XF86AudioMute",
  MediaPlayPause: "XF86AudioPlay",
};

/** Punctuation keysyms, keyed by `KeyboardEvent.code` so shift doesn't change them. */
const CODE_KEYSYM: Record<string, string> = {
  Minus: "minus",
  Equal: "equal",
  BracketLeft: "bracketleft",
  BracketRight: "bracketright",
  Backslash: "backslash",
  Semicolon: "semicolon",
  Quote: "apostrophe",
  Backquote: "grave",
  Comma: "comma",
  Period: "period",
  Slash: "slash",
  Space: "space",
};

const MODIFIER_KEYS = new Set([
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "AltGraph",
  "OS",
  "Super",
  "Hyper",
  "Fn",
]);

export type KeyIntent =
  | { readonly kind: "type"; readonly text: string }
  | { readonly kind: "key"; readonly combo: string };

export interface KeyLike {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

/**
 * Printable characters without ctrl/alt/super become `Type` text (shift is already applied by the
 * browser's layout). Everything else becomes an xkb combo like "ctrl+shift+t" or "super+Return".
 */
export function keyIntent(e: KeyLike): KeyIntent | null {
  if (MODIFIER_KEYS.has(e.key) || e.key === "Dead" || e.key === "Unidentified") return null;
  const chorded = e.ctrlKey || e.altKey || e.metaKey;

  if (!chorded && e.key.length === 1 && e.key !== " ") return { kind: "type", text: e.key };
  if (!chorded && e.key === " ") return { kind: "type", text: " " };

  let base = SPECIAL[e.key];
  if (!base && /^F\d{1,2}$/.test(e.key)) base = e.key;
  if (!base) {
    if (/^Key[A-Z]$/.test(e.code)) base = e.code.slice(3).toLowerCase();
    else if (/^Digit\d$/.test(e.code)) base = e.code.slice(5);
    else if (/^Numpad\d$/.test(e.code)) base = `KP_${e.code.slice(6)}`;
    else if (CODE_KEYSYM[e.code]) base = CODE_KEYSYM[e.code];
    else if (e.key.length === 1) base = e.key.toLowerCase();
  }
  if (!base) return null;

  const mods: string[] = [];
  if (e.ctrlKey) mods.push("ctrl");
  if (e.altKey) mods.push("alt");
  // Shift only matters for chords and special keys (shift+Tab), not for plain letters.
  if (e.shiftKey) mods.push("shift");
  if (e.metaKey) mods.push("super");
  return { kind: "key", combo: [...mods, base].join("+") };
}

/** Wheel delta → lines (positive = down). */
export function wheelLines(e: { deltaY: number; deltaMode: number }): number {
  if (e.deltaMode === 1) return e.deltaY;
  if (e.deltaMode === 2) return e.deltaY * 10;
  return e.deltaY / 40;
}

const PRINTS = new Map(PRINTING_KEYS.map(([dom, , plain, shifted]) => [dom, { plain, shifted }]));

export type KeyPress =
  /** A key to hold and let go, by Linux evdev code. */
  | { readonly kind: "code"; readonly code: number }
  /** A character the desktop's US keyboard has on another key, or not at all. */
  | { readonly kind: "text"; readonly text: string };

/**
 * A key pressed while controlling a desktop → what to send. Mostly the physical key itself
 * (layout-independent), so the remote sees exactly what you press and release: modifiers held
 * across clicks (super+drag), chords, arrows held down. When the key types something else on your
 * keyboard than it would on the desktop's US one (another layout, an accent, Caps Lock), it's the
 * character that's sent, so what arrives is always what you typed.
 *
 * On a Mac, ⌘ is sent as Ctrl (so ⌘C/⌘V/⌘T do what your hands expect in Linux apps) and Control is
 * sent as Super (Hyprland's modifier: ctrl+drag moves windows).
 */
export function keyPress(e: KeyLike, macKeys: boolean): KeyPress | null {
  if (macKeys) {
    if (e.code === "MetaLeft" || e.code === "MetaRight")
      return { kind: "code", code: OTHER_KEYS.ControlLeft };
    if (e.code === "ControlLeft" || e.code === "ControlRight")
      return { kind: "code", code: OTHER_KEYS.MetaLeft };
  }
  if (e.key === "Dead") return null; // an accent waiting for its letter, which brings it along
  // Num Lock is on over there: with it off here, the number pad's Home and arrows are those keys.
  const moves = e.code.startsWith("Numpad") ? EVDEV[e.key] : undefined;
  if (moves !== undefined && e.code !== "NumpadEnter") return { kind: "code", code: moves };

  const typed = [...e.key].length === 1 ? e.key : null;
  // AltGr reads as Ctrl+Alt on Windows; with a character of its own it isn't a shortcut.
  const shortcut = e.metaKey || (macKeys ? e.ctrlKey || e.altKey : e.ctrlKey !== e.altKey);
  const prints = PRINTS.get(e.code);
  if (prints && typed !== null && !shortcut) {
    const altGr = e.ctrlKey && e.altKey;
    const there = e.shiftKey ? prints.shifted : prints.plain;
    if (typed !== there && !(altGr && typed === prints.plain)) return { kind: "text", text: typed };
  }
  const code = EVDEV[e.code];
  if (code !== undefined) return { kind: "code", code };
  return typed !== null && !shortcut ? { kind: "text", text: typed } : null;
}

/** What to send for a key event, in order. */
export type KeyAction =
  | { readonly _tag: "KeyCode"; readonly code: number; readonly down: boolean }
  | { readonly _tag: "Type"; readonly text: string };

const MODIFIER_CODES = /^(Shift|Control|Alt|Meta)(Left|Right)$/;

/**
 * The keys held here, and which are held there for them (they can differ: see `keyPress`), so each
 * one that goes down there also comes up. macOS never says when a key is let go while ⌘ is held:
 * left down, ⌘C would type "ccccc" over there. So with ⌘, keys are struck instead: down and up
 * together, and again each time this keyboard repeats them.
 */
export class HeldKeys {
  readonly #held = new Map<string, number>();
  readonly #mac: boolean;
  constructor(mac: boolean) {
    this.#mac = mac;
  }

  get size(): number {
    return this.#held.size;
  }

  press(e: KeyLike & { readonly repeat: boolean }): ReadonlyArray<KeyAction> {
    const press = keyPress(e, this.#mac);
    if (!press) return [];
    if (press.kind === "text") return [{ _tag: "Type", text: press.text }];
    // The remote app auto-repeats on its own while the key stays down.
    if (e.repeat && this.#held.has(e.code)) return [];
    const { code } = press;
    const down: KeyAction = { _tag: "KeyCode", code, down: true };
    if (this.#mac && e.metaKey && !MODIFIER_CODES.test(e.code))
      return [down, { _tag: "KeyCode", code, down: false }];
    this.#held.set(e.code, code);
    return [down];
  }

  release(e: Pick<KeyLike, "code">): ReadonlyArray<KeyAction> {
    // With ⌘, whatever was down before it may have been let go unheard as well.
    const unheard =
      this.#mac && e.code.startsWith("Meta")
        ? [...this.#held.keys()].filter((key) => !MODIFIER_CODES.test(key))
        : [];
    return [...unheard, e.code].flatMap((key) => {
      const code = this.#held.get(key);
      this.#held.delete(key);
      return code === undefined ? [] : [{ _tag: "KeyCode", code, down: false }];
    });
  }

  clear(): void {
    this.#held.clear();
  }
}
