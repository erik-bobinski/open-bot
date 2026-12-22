/**
 * Raw key codes (Linux evdev, what Take control sends) → what wtype needs. A bot desktop gets
 * keys through wtype, one short-lived virtual keyboard per run, so a key can't be held across
 * runs: modifiers are tracked here and each key goes out as a chord with them.
 */
const NAMES: Record<number, string> = {
  1: "Escape",
  12: "minus",
  13: "equal",
  14: "BackSpace",
  15: "Tab",
  26: "bracketleft",
  27: "bracketright",
  28: "Return",
  39: "semicolon",
  40: "apostrophe",
  41: "grave",
  43: "backslash",
  51: "comma",
  52: "period",
  53: "slash",
  57: "space",
  58: "Caps_Lock",
  87: "F11",
  88: "F12",
  96: "KP_Enter",
  102: "Home",
  103: "Up",
  104: "Prior",
  105: "Left",
  106: "Right",
  107: "End",
  108: "Down",
  109: "Next",
  110: "Insert",
  111: "Delete",
};
const ROWS: ReadonlyArray<[number, string]> = [
  [16, "qwertyuiop"],
  [30, "asdfghjkl"],
  [44, "zxcvbnm"],
];
for (const [start, letters] of ROWS) [...letters].forEach((l, i) => (NAMES[start + i] = l));
for (let i = 0; i < 9; i++) NAMES[2 + i] = String(i + 1);
NAMES[11] = "0";
for (let i = 0; i < 10; i++) NAMES[59 + i] = `F${i + 1}`;

/** Modifier codes → wtype's modifier names. */
export const MODIFIERS: Readonly<Record<number, string>> = {
  29: "ctrl",
  97: "ctrl",
  42: "shift",
  54: "shift",
  56: "alt",
  100: "altgr",
  125: "logo",
  126: "logo",
};

export const keysymFor = (code: number): string | undefined => NAMES[code];

/** US-layout shifted symbols: wtype's keymap has one level per key, so Shift can't pick them. */
const SHIFTED: Readonly<Record<string, string>> = {
  "1": "!",
  "2": "@",
  "3": "#",
  "4": "$",
  "5": "%",
  "6": "^",
  "7": "&",
  "8": "*",
  "9": "(",
  "0": ")",
  minus: "_",
  equal: "+",
  bracketleft: "{",
  bracketright: "}",
  semicolon: ":",
  apostrophe: '"',
  grave: "~",
  backslash: "|",
  comma: "<",
  period: ">",
  slash: "?",
};

/**
 * wtype arguments for one key press with the modifiers being held. Shift alone on a printable
 * key types the shifted character as text (A, !, ?; `-k` names are case-insensitive, so `-k A`
 * would give "a"); any other combination keeps the modifiers, so shortcuts like Ctrl+Shift+T
 * and Shift+Tab still arrive as shortcuts.
 */
export const chordArgs = (keysym: string, held: ReadonlySet<string>): string[] => {
  if (held.size === 1 && held.has("shift")) {
    const shifted = /^[a-z]$/.test(keysym) ? keysym.toUpperCase() : SHIFTED[keysym];
    if (shifted) return ["--", shifted];
  }
  return [
    ...[...held].flatMap((m) => ["-M", m]),
    "-k",
    keysym,
    ...[...held].reverse().flatMap((m) => ["-m", m]),
  ];
};
