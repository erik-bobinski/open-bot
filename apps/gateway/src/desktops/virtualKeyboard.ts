import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { OTHER_KEYS } from "@open-bot/contracts/keyboard";

import {
  comboFor,
  keymap,
  MODIFIER_BITS,
  NUM_LOCK_BIT,
  SHIFT,
  type Stroke,
  strokesFor,
} from "./keyboard.ts";
import { i32, str, u32, type WaylandConnection } from "./wayland.ts";

/**
 * A keyboard for a desktop, through the virtual-keyboard protocol: one device with a whole US
 * layout that stays connected, so every key arrives with its own key code, modifiers can be held
 * (over a click too) and a held key repeats, like the keyboard on a desk.
 *
 * Don't swap this for a tool like wtype. Those make a new keyboard per run and number its keys from
 * 1 in the order they're used, so apps see a "." come from the Escape key, or the 14th different
 * letter from Backspace; Chromium then drops it or deletes instead. `pnpm run verify` types every
 * character into a real browser on a real bot desktop to keep it that way.
 */
export interface VirtualKeyboard {
  /** A key going down or up, by evdev code. */
  readonly key: (code: number, down: boolean) => void;
  readonly type: (text: string) => Promise<void>;
  /** "ctrl+l", "Return", "alt+Tab". Throws for a key that doesn't exist. */
  readonly press: (combo: string) => Promise<void>;
  readonly releaseAll: () => void;
}

/** Let go of everything after this long without a key event: an app that lost its connection
    can't send the release, and the key would repeat for good. */
const HOLD_MS = 30_000;
/** Keys sent before waiting for apps to catch up, and how long that takes per key. */
const BATCH = 8;
const MS_PER_KEY = 2;

/** How long a focused text field gets to say it takes text. */
const FIELD_MS = 700;
/** No news from it for this long: it has caught up with the keys before. */
const QUIET_MS = 60;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Plugs a keyboard into the desktop at the other end of `conn`, until that closes. */
export async function addVirtualKeyboard(conn: WaylandConnection): Promise<VirtualKeyboard> {
  const seat = conn.bind("wl_seat", 1);
  const manager = conn.bind("zwp_virtual_keyboard_manager_v1", 1);
  if (seat === null || manager === null)
    throw new Error("the desktop has no virtual keyboard support");
  const keyboard = conn.newId();
  conn.send(manager, 0, [u32(seat), u32(keyboard)]); // create_virtual_keyboard

  const setLayout = async (extra: ReadonlyArray<string>) => {
    const text = Buffer.from(`${keymap(extra)}\0`);
    const file = NodePath.join(NodeOS.tmpdir(), `open-bot-keymap-${NodeCrypto.randomUUID()}`);
    NodeFS.writeFileSync(file, text, { flag: "wx", mode: 0o600 });
    const fd = NodeFS.openSync(file, "r");
    NodeFS.unlinkSync(file);
    try {
      await conn.sendFile(keyboard, 0, [u32(1), u32(text.length)], fd); // keymap, xkb text v1
    } finally {
      NodeFS.closeSync(fd);
    }
    await conn.roundtrip();
    if (conn.closed()) throw new Error("the desktop refused the keyboard layout");
  };

  const down = new Set<number>();
  const heldBits = () => [...down].reduce((bits, code) => bits | (MODIFIER_BITS[code] ?? 0), 0);
  const modifiers = (bits: number, group = 0) =>
    conn.send(keyboard, 2, [u32(bits), u32(0), u32(NUM_LOCK_BIT), u32(group)]);
  const event = (code: number, isDown: boolean) =>
    conn.send(keyboard, 1, [i32(Math.round(performance.now())), u32(code), u32(isDown ? 1 : 0)]);
  const alive = () => {
    if (conn.closed()) throw new Error("the desktop's keyboard went away");
  };

  let release: NodeJS.Timeout | undefined;
  const key = (code: number, isDown: boolean) => {
    if (!Number.isInteger(code) || code < 1 || code > 247)
      throw new Error(`no key has code ${code}`);
    alive();
    clearTimeout(release);
    if (isDown) down.add(code);
    else down.delete(code);
    event(code, isDown);
    if (MODIFIER_BITS[code]) modifiers(heldBits());
    if (down.size) release = setTimeout(releaseAll, HOLD_MS).unref();
  };
  const releaseAll = () => {
    clearTimeout(release);
    for (const code of down) event(code, false);
    down.clear();
    modifiers(0);
  };

  /** Types strokes with exactly the modifiers they need, whatever is being held meanwhile. */
  const strike = async (strokes: ReadonlyArray<Stroke>) => {
    const shiftKey = down.has(SHIFT) ? OTHER_KEYS.ShiftRight : SHIFT;
    let shift = false;
    let group = 0;
    modifiers(0);
    const settle = (nextShift: boolean, nextGroup: number) => {
      if (nextShift === shift && nextGroup === group) return;
      if (nextShift !== shift) event(shiftKey, nextShift);
      shift = nextShift;
      group = nextGroup;
      modifiers(shift ? 1 : 0, group);
    };
    for (const [i, stroke] of strokes.entries()) {
      settle(stroke.shift, stroke.extra === undefined ? 0 : 1);
      event(stroke.code, true);
      event(stroke.code, false);
      if (i % BATCH !== BATCH - 1) continue;
      await conn.roundtrip();
      await sleep(BATCH * MS_PER_KEY);
      alive();
    }
    settle(false, 0);
    modifiers(heldBits());
    await conn.roundtrip();
    alive();
  };

  // Beside the keys, a way to put text straight into the focused field, as an on-screen keyboard
  // does (input-method protocol). It stays for as long as the keyboard: apps take a moment to
  // notice one come or go, and lose what's typed meanwhile.
  const methods = conn.bind("zwp_input_method_manager_v2", 1);
  let method = methods === null ? null : conn.newId();
  let serial = 0;
  let onDone = () => {};
  // What the desktop says about the focused field. It's announced in parts, and holds from "done".
  const announced = { focused: false, before: null as string | null };
  let field = { ...announced };
  if (methods !== null && method !== null) {
    conn.on(method, (op, args) => {
      if (op === 0) Object.assign(announced, { focused: true, before: null }); // activate
      if (op === 1) announced.focused = false; // deactivate
      if (op === 2) {
        const around = Buffer.from(args.string()); // surrounding_text: with the cursor in bytes
        announced.before = around.subarray(0, args.u32()).toString();
      }
      if (op === 5) {
        serial++;
        field = { ...announced };
      }
      if (op === 6 && method !== null) {
        conn.send(method, 6, []); // unavailable: the desktop has an input method of its own
        method = null;
      }
      if (op >= 5) onDone();
    });
    conn.send(methods, 0, [u32(seat), u32(method)]); // get_input_method
  }
  /** The next news of the field, or `ms` without any (false). */
  const news = (ms: number) =>
    new Promise<boolean>((done) => {
      const late = setTimeout(() => done(false), ms);
      onDone = () => {
        clearTimeout(late);
        done(true);
      };
    });
  const waitFor = async (ready: () => boolean, ms: number) => {
    for (const end = Date.now() + ms; !ready() && Date.now() < end;)
      await news(Math.max(1, end - Date.now()));
    return ready();
  };
  /** False when no field takes text, so its keys have to be pressed. */
  const handOver = async (text: string): Promise<boolean> => {
    await waitFor(() => method === null || field.focused, FIELD_MS);
    if (method === null || !field.focused) return false;
    let before: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      // Chromium drops text that comes while it's still telling about the keys before it.
      for (let i = 0; i < 50 && (await news(QUIET_MS)); i++);
      if (attempt > 0 && field.before !== before) return true; // it came after all, just late
      before = field.before;
      conn.send(method, 0, [str(text)]); // commit_string
      conn.send(method, 3, [u32(serial)]); // commit
      await conn.roundtrip();
      alive();
      // A field that says what's in it says so again once the text is there; if not, it was lost.
      if (before === null || (await waitFor(() => field.before !== before, FIELD_MS))) return true;
    }
    return true;
  };

  let lent: ReadonlyArray<string> = [];
  const type = async (text: string) => {
    alive();
    let handedOver = false;
    for (const { extra, strokes, emoji } of strokesFor(text)) {
      if (emoji) handedOver = await handOver(emoji);
      if (emoji !== undefined && handedOver) continue;
      if (extra.some((char, i) => lent[i] !== char)) {
        await setLayout(extra);
        lent = extra;
      }
      await strike(strokes);
    }
  };

  await setLayout([]);
  modifiers(0);
  await conn.roundtrip();

  return {
    key,
    type,
    press: async (combo) => {
      const found = comboFor(combo);
      if (!found)
        throw new Error(
          `there's no "${combo}" on a keyboard. Use a character or a name like Return, Tab, Page_Up or F5, with ctrl+, alt+, shift+ or super+ in front`,
        );
      if (found.key.extra !== undefined) {
        if (!found.modifiers.length) return type(found.key.extra);
        throw new Error(`"${combo}" isn't a shortcut on this keyboard`);
      }
      const keys = [...found.modifiers];
      if (found.key.shift && !keys.includes(SHIFT)) keys.push(SHIFT);
      const mine = keys.filter((code) => !down.has(code));
      for (const code of mine) key(code, true);
      key(found.key.code, true);
      key(found.key.code, false);
      for (const code of mine.reverse()) key(code, false);
      await conn.roundtrip();
      alive();
    },
    releaseAll,
  };
}
