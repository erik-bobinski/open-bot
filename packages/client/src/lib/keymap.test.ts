import { EVDEV, NUMPAD_KEYS, PRINTING_KEYS } from "@open-bot/contracts/keyboard";
import { describe, expect, it } from "vite-plus/test";

import { HeldKeys, type KeyLike, keyPress } from "./keymap.ts";

const press = (code: string, key: string, held: Partial<KeyLike> = {}, mac = false) =>
  keyPress(
    { code, key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...held },
    mac,
  );
const code = (dom: string) => ({ kind: "code", code: EVDEV[dom] });
const text = (value: string) => ({ kind: "text", text: value });

describe("keyPress", () => {
  it("sends the physical key for everything a US keyboard types", () => {
    for (const [dom, , plain, shifted] of PRINTING_KEYS) {
      expect(press(dom, plain)).toEqual(code(dom));
      expect(press(dom, shifted, { shiftKey: true })).toEqual(code(dom));
    }
    for (const [dom, , types] of NUMPAD_KEYS) expect(press(dom, types)).toEqual(code(dom));
  });
  it("sends the character when this keyboard has it on another key", () => {
    expect(press("KeyQ", "a")).toEqual(text("a")); // French
    expect(press("Digit2", '"', { shiftKey: true })).toEqual(text('"')); // British
    expect(press("KeyE", "€", { ctrlKey: true, altKey: true })).toEqual(text("€")); // AltGr
    expect(press("KeyE", "é")).toEqual(text("é")); // after a dead key, which sends nothing
    expect(press("Quote", "Dead")).toBeNull();
    expect(press("KeyA", "A")).toEqual(text("A")); // Caps Lock
  });
  it("keeps shortcuts as keys", () => {
    expect(press("KeyQ", "a", { ctrlKey: true })).toEqual(code("KeyQ"));
    expect(press("KeyC", "ç", { altKey: true }, true)).toEqual(code("KeyC"));
    expect(press("KeyT", "t", { ctrlKey: true, altKey: true })).toEqual(code("KeyT"));
  });
  it("sends what the number pad does here", () => {
    expect(press("Numpad7", "Home")).toEqual(code("Home"));
    expect(press("NumpadDecimal", "Delete")).toEqual(code("Delete"));
    expect(press("NumpadEnter", "Enter")).toEqual(code("NumpadEnter"));
  });
  it("swaps ⌘ and Control on a Mac", () => {
    expect(press("MetaLeft", "Meta", { metaKey: true }, true)).toEqual(code("ControlLeft"));
    expect(press("ControlLeft", "Control", { ctrlKey: true }, true)).toEqual(code("MetaLeft"));
  });
});

describe("HeldKeys", () => {
  const typing = (mac: boolean) => {
    const held = new HeldKeys(mac);
    const sent: string[] = [];
    const say = (actions: ReturnType<HeldKeys["press"]>) => {
      for (const a of actions)
        sent.push(a._tag === "Type" ? a.text : `${a.down ? "+" : "-"}${a.code}`);
    };
    return {
      held,
      sent,
      down: (code: string, key: string, more: Partial<KeyLike & { repeat: boolean }> = {}) =>
        say(
          held.press({
            code,
            key,
            ctrlKey: false,
            altKey: false,
            shiftKey: false,
            metaKey: false,
            repeat: false,
            ...more,
          }),
        ),
      up: (code: string) => say(held.release({ code })),
    };
  };
  const [CTRL, C, SHIFT] = [EVDEV.ControlLeft, EVDEV.KeyC, EVDEV.ShiftLeft];

  it("holds a key for as long as it's held here", () => {
    const k = typing(false);
    k.down("KeyC", "c");
    k.down("KeyC", "c", { repeat: true });
    expect(k.sent).toEqual([`+${C}`]);
    k.up("KeyC");
    expect(k.sent).toEqual([`+${C}`, `-${C}`]);
    expect(k.held.size).toBe(0);
  });
  it("leaves no key down after a ⌘ shortcut, though macOS never says it was let go", () => {
    const k = typing(true);
    k.down("MetaLeft", "Meta", { metaKey: true });
    k.down("KeyC", "c", { metaKey: true });
    k.up("MetaLeft");
    expect(k.sent).toEqual([`+${CTRL}`, `+${C}`, `-${C}`, `-${CTRL}`]);
    expect(k.held.size).toBe(0);
  });
  it("repeats a ⌘ shortcut while it's held", () => {
    const k = typing(true);
    k.down("MetaLeft", "Meta", { metaKey: true });
    k.down("KeyC", "c", { metaKey: true });
    k.down("KeyC", "c", { metaKey: true, repeat: true });
    expect(k.sent).toEqual([`+${CTRL}`, `+${C}`, `-${C}`, `+${C}`, `-${C}`]);
  });
  it("lets go of a key that was down before ⌘, and keeps Shift", () => {
    const k = typing(true);
    k.down("ShiftLeft", "Shift", { shiftKey: true });
    k.down("KeyC", "C", { shiftKey: true });
    k.down("MetaLeft", "Meta", { shiftKey: true, metaKey: true });
    k.up("MetaLeft");
    expect(k.sent).toEqual([`+${SHIFT}`, `+${C}`, `+${CTRL}`, `-${C}`, `-${CTRL}`]);
    k.up("ShiftLeft");
    expect(k.held.size).toBe(0);
  });
});
