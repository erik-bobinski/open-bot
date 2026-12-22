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

interface KeyLike {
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

/**
 * `KeyboardEvent.code` (physical key, layout-independent) → Linux evdev keycode, so the remote
 * sees exactly the keys you press and release — modifiers held across clicks (super+drag),
 * chords, arrows held down — instead of synthesized text.
 */
const EVDEV: Record<string, number> = {
  Escape: 1,
  Digit1: 2,
  Digit2: 3,
  Digit3: 4,
  Digit4: 5,
  Digit5: 6,
  Digit6: 7,
  Digit7: 8,
  Digit8: 9,
  Digit9: 10,
  Digit0: 11,
  Minus: 12,
  Equal: 13,
  Backspace: 14,
  Tab: 15,
  KeyQ: 16,
  KeyW: 17,
  KeyE: 18,
  KeyR: 19,
  KeyT: 20,
  KeyY: 21,
  KeyU: 22,
  KeyI: 23,
  KeyO: 24,
  KeyP: 25,
  BracketLeft: 26,
  BracketRight: 27,
  Enter: 28,
  ControlLeft: 29,
  KeyA: 30,
  KeyS: 31,
  KeyD: 32,
  KeyF: 33,
  KeyG: 34,
  KeyH: 35,
  KeyJ: 36,
  KeyK: 37,
  KeyL: 38,
  Semicolon: 39,
  Quote: 40,
  Backquote: 41,
  ShiftLeft: 42,
  Backslash: 43,
  KeyZ: 44,
  KeyX: 45,
  KeyC: 46,
  KeyV: 47,
  KeyB: 48,
  KeyN: 49,
  KeyM: 50,
  Comma: 51,
  Period: 52,
  Slash: 53,
  ShiftRight: 54,
  NumpadMultiply: 55,
  AltLeft: 56,
  Space: 57,
  CapsLock: 58,
  F1: 59,
  F2: 60,
  F3: 61,
  F4: 62,
  F5: 63,
  F6: 64,
  F7: 65,
  F8: 66,
  F9: 67,
  F10: 68,
  NumLock: 69,
  ScrollLock: 70,
  Numpad7: 71,
  Numpad8: 72,
  Numpad9: 73,
  NumpadSubtract: 74,
  Numpad4: 75,
  Numpad5: 76,
  Numpad6: 77,
  NumpadAdd: 78,
  Numpad1: 79,
  Numpad2: 80,
  Numpad3: 81,
  Numpad0: 82,
  NumpadDecimal: 83,
  IntlBackslash: 86,
  F11: 87,
  F12: 88,
  NumpadEnter: 96,
  ControlRight: 97,
  NumpadDivide: 98,
  PrintScreen: 99,
  AltRight: 100,
  Home: 102,
  ArrowUp: 103,
  PageUp: 104,
  ArrowLeft: 105,
  ArrowRight: 106,
  End: 107,
  ArrowDown: 108,
  PageDown: 109,
  Insert: 110,
  Delete: 111,
  AudioVolumeMute: 113,
  AudioVolumeDown: 114,
  AudioVolumeUp: 115,
  Pause: 119,
  MetaLeft: 125,
  MetaRight: 126,
  ContextMenu: 127,
};

const LEFT_CTRL = 29;
const LEFT_META = 125;

/**
 * Physical key → remote evdev code. On a Mac, ⌘ is sent as Ctrl (so ⌘C/⌘V/⌘T do what your hands
 * expect in Linux apps) and Control is sent as Super (Hyprland's modifier: ctrl+drag moves windows).
 */
export function evdevCode(code: string, macKeys: boolean): number | null {
  if (macKeys) {
    if (code === "MetaLeft" || code === "MetaRight") return LEFT_CTRL;
    if (code === "ControlLeft" || code === "ControlRight") return LEFT_META;
  }
  return EVDEV[code] ?? null;
}
