import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { EVDEV, OTHER_KEYS, PRINTING_KEYS } from "@open-bot/contracts/keyboard";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { keyIntent } from "../../../../packages/client/src/lib/keymap.ts";
import { comboFor, keymap, strokesFor } from "./keyboard.ts";
import { addVirtualKeyboard } from "./virtualKeyboard.ts";
import { Args, connectWayland, str, u32 } from "./wayland.ts";

/** What each key types, by code: the other direction of the table the keyboard uses. */
const TYPES = new Map(PRINTING_KEYS.map(([, code, plain, shifted]) => [code, { plain, shifted }]));
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));

describe("the keyboard table", () => {
  it("has every ASCII character once, each key with its own code", () => {
    const chars = PRINTING_KEYS.flatMap(([, , plain, shifted]) => [plain, shifted]);
    expect([...new Set(chars)].sort()).toEqual([...ASCII].sort());
    const codes = Object.values(EVDEV);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe("text to key presses", () => {
  it("presses the key that has the character", () => {
    for (const char of ASCII) {
      const { code, shift, extra } = strokesFor(char)[0]!.strokes[0]!;
      expect(extra).toBeUndefined();
      expect(TYPES.get(code)?.[shift ? "shifted" : "plain"], char).toBe(char);
    }
  });
  it("lends letter keys to characters the layout doesn't have", () => {
    const [run, ...more] = strokesFor("né€n");
    expect(more).toEqual([]);
    expect(run!.extra).toEqual(["é", "€"]);
    expect(run!.strokes.map((s) => s.extra)).toEqual([undefined, "é", "€", undefined]);
    for (const { code } of run!.strokes) expect(TYPES.has(code)).toBe(true);
    expect(keymap(["é"])).toContain("symbols[Group2] = [ U00E9 ]");
  });
  it("starts over with a new layout when it runs out of keys to lend", () => {
    const text = Array.from({ length: 120 }, (_, i) => String.fromCharCode(0x4e00 + i)).join("");
    const runs = strokesFor(text);
    expect(runs.length).toBe(3);
    expect(runs.flatMap((r) => r.strokes.map((s) => s.extra)).join("")).toBe(text);
  });
  it("keeps an emoji whole", () => {
    expect(strokesFor("ok 👨‍👩‍👧!").map((r) => r.emoji)).toEqual([undefined, "👨‍👩‍👧", undefined]);
  });
  it("types line breaks and tabs with their keys, and no other control character", () => {
    const codes = strokesFor("a\r\nb\n\tc\u0003\u001b").flatMap((r) =>
      r.strokes.map((s) => s.code),
    );
    const { Enter, Tab } = OTHER_KEYS;
    expect(codes).toEqual([EVDEV.KeyA, Enter, EVDEV.KeyB, Enter, Tab, EVDEV.KeyC]);
  });
});

describe("shortcuts", () => {
  const { ControlLeft, ShiftLeft, MetaLeft, AltLeft } = OTHER_KEYS;
  const key = (code: number, shift = false) => ({ code, shift });
  it.each([
    ["Return", [], key(OTHER_KEYS.Enter)],
    ["ctrl+shift+t", [ControlLeft, ShiftLeft], key(EVDEV.KeyT!)],
    ["ctrl+T", [ControlLeft], key(EVDEV.KeyT!)],
    ["T", [], key(EVDEV.KeyT!, true)],
    ["ctrl+period", [ControlLeft], key(EVDEV.Period!)],
    ["ctrl+.", [ControlLeft], key(EVDEV.Period!)],
    ["ctrl++", [ControlLeft], key(EVDEV.Equal!, true)],
    ["+", [], key(EVDEV.Equal!, true)],
    ["super+Return", [MetaLeft], key(OTHER_KEYS.Enter)],
    ["alt+Page_Down", [AltLeft], key(OTHER_KEYS.PageDown)],
    ["super", [], key(MetaLeft)],
  ])("%s", (combo, modifiers, pressed) => {
    expect(comboFor(combo)).toEqual({ modifiers, key: pressed });
  });
  it("says so when there's no such key", () => {
    for (const combo of ["", "ctrl+", "ctrl+nope", "hyper+a"]) expect(comboFor(combo)).toBeNull();
  });
  it("knows every shortcut the phone's keys can make", () => {
    const names = [
      "Enter",
      "Backspace",
      "PageUp",
      "PageDown",
      "PrintScreen",
      "ContextMenu",
      "Pause",
    ];
    const plain = { altKey: false, shiftKey: false, metaKey: false };
    const presses = [
      ...Object.keys(EVDEV).map((code) => ({ code, key: code })),
      ...PRINTING_KEYS.map(([code, , char]) => ({ code, key: char })),
      ...names.map((name) => ({ code: name, key: name })),
    ];
    for (const press of presses) {
      const intent = keyIntent({ ...press, ...plain, ctrlKey: true });
      if (intent?.kind === "key") expect(comboFor(intent.combo), intent.combo).not.toBeNull();
    }
  });
});

/** A compositor that only listens: what the keyboard sends, in order. */
interface Heard {
  readonly keys: Array<{ code: number; down: boolean; mods: number; group: number }>;
  readonly path: string;
}
const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((undo) => undo()));

const listen = async (): Promise<Heard> => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-kb-"));
  const path = NodePath.join(dir, "wayland");
  const keys: Heard["keys"] = [];
  const globals = ["wl_seat", "zwp_virtual_keyboard_manager_v1"];
  const server = NodeNet.createServer((sock) => {
    const event = (obj: number, op: number, ...parts: Buffer[]) => {
      const body = Buffer.concat(parts);
      sock.write(Buffer.concat([u32(obj), u32(((8 + body.length) << 16) | op), body]));
    };
    const objects = new Map<number, string>([[1, "display"]]);
    let mods = 0;
    let group = 0;
    let buf = Buffer.alloc(0);
    sock.on("error", () => {});
    sock.on("data", (data) => {
      buf = Buffer.concat([buf, data]);
      while (buf.length >= 8 && buf.length >= buf.readUInt32LE(4) >>> 16) {
        const word = buf.readUInt32LE(4);
        const what = `${objects.get(buf.readUInt32LE(0))}.${word & 0xffff}`;
        const args = new Args(buf.subarray(8, word >>> 16));
        buf = buf.subarray(word >>> 16);
        if (what === "display.0") event(args.u32(), 0, u32(0));
        if (what === "display.1") {
          const registry = args.u32();
          objects.set(registry, "registry");
          globals.forEach((name, i) => event(registry, 0, u32(i), str(name), u32(1)));
        }
        if (what === "registry.0") {
          args.u32();
          const name = args.string();
          args.u32();
          objects.set(args.u32(), name);
        }
        if (what === "zwp_virtual_keyboard_manager_v1.0") {
          args.u32();
          objects.set(args.u32(), "keyboard");
        }
        if (what === "keyboard.1") {
          args.u32();
          keys.push({ code: args.u32(), down: args.u32() === 1, mods, group });
        }
        if (what === "keyboard.2") {
          mods = args.u32();
          args.u32();
          args.u32();
          group = args.u32();
        }
      }
    });
  });
  await new Promise<void>((done) => server.listen(path, done));
  cleanups.push(() => {
    server.close();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });
  return { keys, path };
};

const plugIn = async (path: string) => {
  const conn = await connectWayland(path);
  cleanups.push(conn.close);
  return { conn, keyboard: await addVirtualKeyboard(conn) };
};

/** Passing the layout's file is Linux's sendmsg, as are the desktops this is for. */
describe.skipIf(process.platform !== "linux")("the virtual keyboard", () => {
  it("types each character with its own key, never a made-up one", async () => {
    const { keys, path } = await listen();
    const { keyboard } = await plugIn(path);
    await keyboard.type(ASCII.join(""));
    const typed = keys
      .filter((k) => k.down && TYPES.has(k.code))
      .map((k) => TYPES.get(k.code)![k.mods === 1 ? "shifted" : "plain"]);
    expect(typed.join("")).toBe(ASCII.join(""));
    // Escape, Backspace, Tab and Enter: what a character turned into when keys were numbered as used.
    for (const code of [1, 14, 15, 28]) expect(keys.some((k) => k.code === code)).toBe(false);
  });
  it("holds modifiers across other input, and types plain text meanwhile", async () => {
    const { keys, path } = await listen();
    const { keyboard } = await plugIn(path);
    keyboard.key(OTHER_KEYS.ControlLeft, true);
    await keyboard.type("é.");
    keyboard.key(EVDEV.KeyC!, true);
    keyboard.key(EVDEV.KeyC!, false);
    keyboard.releaseAll();
    await keyboard.press("ctrl+shift+t");
    const downs = keys.filter((k) => k.down).map(({ code, mods, group }) => [code, mods, group]);
    expect(downs).toEqual([
      [OTHER_KEYS.ControlLeft, 0, 0],
      [2, 0, 1], // é, lent the 1 key
      [EVDEV.Period, 0, 0],
      [EVDEV.KeyC, 4, 0],
      [OTHER_KEYS.ControlLeft, 0, 0],
      [OTHER_KEYS.ShiftLeft, 4, 0],
      [EVDEV.KeyT, 5, 0],
    ]);
    expect(keys.filter((k) => k.down).length).toBe(keys.filter((k) => !k.down).length);
  });
  it("refuses what it can't press, instead of dropping it", async () => {
    const { path } = await listen();
    const { conn, keyboard } = await plugIn(path);
    await expect(keyboard.press("ctrl+nope")).rejects.toThrow(/no "ctrl\+nope"/);
    expect(() => keyboard.key(9999, true)).toThrow(/9999/);
    conn.close();
    await expect(keyboard.type("a")).rejects.toThrow(/went away/);
  });
});

describe("no other way to type", () => {
  it("nothing runs a tool that makes up its own keyboard", () => {
    // See virtualKeyboard.ts for what these do to a "." in Chromium.
    const src = NodePath.resolve(import.meta.dirname, "..");
    const banned = /["'`](wtype|xdotool|dotool|wlrctl)["'`\s]|ydotool[^\n]*["'`]type["'`]/;
    const found = NodeFS.readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .filter((file) => banned.test(NodeFS.readFileSync(NodePath.join(src, file), "utf8")));
    expect(found, "type through desktops/virtualKeyboard.ts instead").toEqual([]);
  });
});
