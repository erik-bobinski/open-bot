import { NUMPAD_KEYS, OTHER_KEYS, PRINTING_KEYS } from "@open-bot/contracts/keyboard";

/**
 * Text and shortcuts → the keys a person would press for them, on the US keyboard in
 * @open-bot/contracts/keyboard. Apps look at which key was pressed as well as at its character:
 * Chromium drops a "." that arrives from the Escape key. So every character here comes from its own
 * key, and one with no key (é, €, 日) borrows a letter's, the way another country's layout would.
 */
export interface Stroke {
  /** Linux evdev code. */
  readonly code: number;
  readonly shift: boolean;
  /** The character this key was lent to, when the layout has no key for it. */
  readonly extra?: string;
}

const CHARS = new Map<string, Stroke>([
  ...PRINTING_KEYS.flatMap(([, code, plain, shifted]): Array<[string, Stroke]> => [
    [shifted, { code, shift: true }],
    [plain, { code, shift: false }], // last, so a space is a plain one
  ]),
  ["\n", { code: OTHER_KEYS.Enter, shift: false }],
  ["\t", { code: OTHER_KEYS.Tab, shift: false }],
]);

/** xkb's names for the keys lent to characters the layout doesn't have, by evdev code. */
const LENDABLE: ReadonlyArray<readonly [code: number, name: string]> = (
  [
    ["AE", 2, 12],
    ["AD", 16, 12],
    ["AC", 30, 11],
    ["AB", 44, 10],
  ] as const
).flatMap(([row, first, count]) =>
  Array.from(
    { length: count },
    (_, i) => [first + i, `${row}${String(i + 1).padStart(2, "0")}`] as const,
  ),
);

/**
 * The layout, for the compositor to compile: a US keyboard, with the characters in `extra` as a
 * second group (layout) on its letter keys.
 */
export const keymap = (extra: ReadonlyArray<string> = []): string =>
  [
    "xkb_keymap {",
    '  xkb_keycodes { include "evdev+aliases(qwerty)" };',
    '  xkb_types { include "complete" };',
    '  xkb_compat { include "complete" };',
    "  xkb_symbols {",
    '    include "pc+us+inet(evdev)"',
    ...extra.map((char, i) => {
      const keysym = `U${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
      return `    key <${LENDABLE[i]![1]}> { symbols[Group2] = [ ${keysym} ] };`;
    }),
    "  };",
    "};",
    "",
  ].join("\n");

export interface Run {
  /** Characters the layout needs added before this run is typed. */
  readonly extra: ReadonlyArray<string>;
  readonly strokes: ReadonlyArray<Stroke>;
  /**
   * Emoji: a key press can't carry one into Chromium (it takes a single UTF-16 unit), so they're
   * handed over as text where the app has a text field for it, and pressed only where it hasn't.
   */
  readonly emoji?: string;
}

/** What to press for `text`, split at emoji and where it needs more borrowed keys than there are. */
export const strokesFor = (text: string): ReadonlyArray<Run> => {
  const runs: Run[] = [];
  let plain = "";
  let emoji = "";
  const end = () => {
    if (plain) runs.push(...pressesFor(plain));
    if (emoji) runs.push(...pressesFor(emoji).map((run, i) => ({ ...run, emoji: i ? "" : emoji })));
    plain = "";
    emoji = "";
  };
  for (const { segment } of new Intl.Segmenter().segment(text.replace(/\r\n?/g, "\n"))) {
    const isEmoji = [...segment].some((char) => char.codePointAt(0)! > 0xffff);
    if (isEmoji ? plain : emoji) end();
    if (isEmoji) emoji += segment;
    else plain += segment;
  }
  end();
  return runs;
};

const pressesFor = (text: string): Run[] => {
  const runs: Run[] = [];
  let extra: string[] = [];
  let strokes: Stroke[] = [];
  const end = () => {
    if (strokes.length) runs.push({ extra, strokes });
    extra = [];
    strokes = [];
  };
  for (const char of text) {
    const known = CHARS.get(char);
    if (known) {
      strokes.push(known);
      continue;
    }
    if (/\p{Cc}|\p{Cs}/u.test(char)) continue; // no such character on any keyboard
    let slot = extra.indexOf(char);
    if (slot < 0) {
      if (extra.length === LENDABLE.length) end();
      slot = extra.push(char) - 1;
    }
    strokes.push({ code: LENDABLE[slot]![0], shift: false, extra: char });
  }
  end();
  return runs;
};

export const SHIFT = OTHER_KEYS.ShiftLeft;

/** Modifier keys → their bit in the layout's real modifiers. */
export const MODIFIER_BITS: Readonly<Record<number, number>> = {
  [OTHER_KEYS.ShiftLeft]: 1,
  [OTHER_KEYS.ShiftRight]: 1,
  [OTHER_KEYS.ControlLeft]: 4,
  [OTHER_KEYS.ControlRight]: 4,
  [OTHER_KEYS.AltLeft]: 8,
  [OTHER_KEYS.AltRight]: 8,
  [OTHER_KEYS.MetaLeft]: 64,
  [OTHER_KEYS.MetaRight]: 64,
};
export const NUM_LOCK_BIT = 16;

const MODIFIERS: Readonly<Record<string, number>> = {
  ctrl: OTHER_KEYS.ControlLeft,
  control: OTHER_KEYS.ControlLeft,
  control_l: OTHER_KEYS.ControlLeft,
  control_r: OTHER_KEYS.ControlRight,
  shift: OTHER_KEYS.ShiftLeft,
  shift_l: OTHER_KEYS.ShiftLeft,
  shift_r: OTHER_KEYS.ShiftRight,
  alt: OTHER_KEYS.AltLeft,
  alt_l: OTHER_KEYS.AltLeft,
  option: OTHER_KEYS.AltLeft,
  altgr: OTHER_KEYS.AltRight,
  alt_r: OTHER_KEYS.AltRight,
  super: OTHER_KEYS.MetaLeft,
  super_l: OTHER_KEYS.MetaLeft,
  super_r: OTHER_KEYS.MetaRight,
  meta: OTHER_KEYS.MetaLeft,
  win: OTHER_KEYS.MetaLeft,
  logo: OTHER_KEYS.MetaLeft,
  cmd: OTHER_KEYS.MetaLeft,
};

/** Key names, in lower case: xkb's, the web's, and the ones people use. Characters name themselves. */
const NAMES: Readonly<Record<string, number>> = {
  ...Object.fromEntries(Object.entries(OTHER_KEYS).map(([dom, code]) => [dom.toLowerCase(), code])),
  ...Object.fromEntries(NUMPAD_KEYS.map(([dom, code]) => [dom.toLowerCase(), code])),
  ...Object.fromEntries(
    NUMPAD_KEYS.filter(([, , types]) => /\d/.test(types)).map(([, code, types]) => [
      `kp_${types}`,
      code,
    ]),
  ),
  return: OTHER_KEYS.Enter,
  esc: OTHER_KEYS.Escape,
  del: OTHER_KEYS.Delete,
  ins: OTHER_KEYS.Insert,
  iso_left_tab: OTHER_KEYS.Tab,
  caps_lock: OTHER_KEYS.CapsLock,
  num_lock: OTHER_KEYS.NumLock,
  scroll_lock: OTHER_KEYS.ScrollLock,
  page_up: OTHER_KEYS.PageUp,
  prior: OTHER_KEYS.PageUp,
  pgup: OTHER_KEYS.PageUp,
  page_down: OTHER_KEYS.PageDown,
  next: OTHER_KEYS.PageDown,
  pgdn: OTHER_KEYS.PageDown,
  left: OTHER_KEYS.ArrowLeft,
  right: OTHER_KEYS.ArrowRight,
  up: OTHER_KEYS.ArrowUp,
  down: OTHER_KEYS.ArrowDown,
  print: OTHER_KEYS.PrintScreen,
  menu: OTHER_KEYS.ContextMenu,
  kp_enter: OTHER_KEYS.NumpadEnter,
  kp_decimal: 83,
  kp_divide: 98,
  kp_multiply: 55,
  kp_subtract: 74,
  kp_add: 78,
  xf86audioraisevolume: OTHER_KEYS.AudioVolumeUp,
  xf86audiolowervolume: OTHER_KEYS.AudioVolumeDown,
  xf86audiomute: OTHER_KEYS.AudioVolumeMute,
  xf86audioplay: OTHER_KEYS.MediaPlayPause,
  xf86audionext: OTHER_KEYS.MediaTrackNext,
  xf86audioprev: OTHER_KEYS.MediaTrackPrevious,
};

/** xkb's names for the characters on the keyboard. */
const CHARACTER_NAMES: Readonly<Record<string, string>> = {
  space: " ",
  exclam: "!",
  quotedbl: '"',
  numbersign: "#",
  dollar: "$",
  percent: "%",
  ampersand: "&",
  apostrophe: "'",
  quote: "'",
  parenleft: "(",
  parenright: ")",
  asterisk: "*",
  plus: "+",
  comma: ",",
  minus: "-",
  period: ".",
  dot: ".",
  slash: "/",
  colon: ":",
  semicolon: ";",
  less: "<",
  equal: "=",
  greater: ">",
  question: "?",
  at: "@",
  bracketleft: "[",
  backslash: "\\",
  bracketright: "]",
  asciicircum: "^",
  underscore: "_",
  grave: "`",
  braceleft: "{",
  bar: "|",
  braceright: "}",
  asciitilde: "~",
};

export interface Combo {
  readonly modifiers: ReadonlyArray<number>;
  readonly key: Stroke;
}

/** "ctrl+shift+t", "Return", "ctrl+period", "alt++" → keys, or null when one isn't on a keyboard. */
export const comboFor = (combo: string): Combo | null => {
  // A "+" at the end is the key itself: "+", "ctrl++".
  const spelled = combo.trim().replace(/(^|\+)\+$/, "$1plus");
  if (spelled.endsWith("+")) return null;
  const parts = spelled
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  const name = parts.pop();
  if (!name) return null;
  const modifiers: number[] = [];
  for (const part of parts) {
    const code = MODIFIERS[part.toLowerCase()];
    if (code === undefined) return null;
    if (!modifiers.includes(code)) modifiers.push(code);
  }
  const code = NAMES[name.toLowerCase()] ?? MODIFIERS[name.toLowerCase()];
  if (code !== undefined) return { modifiers, key: { code, shift: false } };
  let char = CHARACTER_NAMES[name.toLowerCase()] ?? name;
  // "ctrl+T" means Ctrl and the T key; Shift is only there when it's asked for.
  if (modifiers.length && /^[A-Z]$/.test(char)) char = char.toLowerCase();
  if ([...char].length !== 1) return null;
  const key = pressesFor(char)[0]?.strokes[0];
  return key ? { modifiers, key } : null;
};
