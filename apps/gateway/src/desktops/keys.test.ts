import { describe, expect, it } from "vite-plus/test";

import { chordArgs, keysymFor, MODIFIERS } from "./keys.ts";

describe("bot desktop keys", () => {
  it("maps evdev codes to keysyms", () => {
    expect(keysymFor(30)).toBe("a");
    expect(keysymFor(2)).toBe("1");
    expect(keysymFor(11)).toBe("0");
    expect(keysymFor(28)).toBe("Return");
    expect(keysymFor(68)).toBe("F10");
    expect(MODIFIERS[42]).toBe("shift");
  });
  it("sends a key as a chord with the held modifiers", () => {
    expect(chordArgs("h", new Set(["shift"]))).toEqual(["--", "H"]);
    expect(chordArgs("1", new Set(["shift"]))).toEqual(["--", "!"]);
    expect(chordArgs("Tab", new Set(["shift"]))).toEqual([
      "-M",
      "shift",
      "-k",
      "Tab",
      "-m",
      "shift",
    ]);
    expect(chordArgs("t", new Set(["ctrl", "shift"]))).toEqual([
      "-M",
      "ctrl",
      "-M",
      "shift",
      "-k",
      "t",
      "-m",
      "shift",
      "-m",
      "ctrl",
    ]);
    expect(chordArgs("Return", new Set())).toEqual(["-k", "Return"]);
  });
});
