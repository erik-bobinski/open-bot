import { describe, expect, it } from "vite-plus/test";

import { comboToWtypeArgs } from "./computer.ts";

describe("comboToWtypeArgs", () => {
  it("presses a bare key", () => {
    expect(comboToWtypeArgs("Return")).toEqual(["-k", "Return"]);
  });
  it("wraps modifiers and releases them in reverse order", () => {
    expect(comboToWtypeArgs("ctrl+shift+t")).toEqual([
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
  });
  it("maps super/meta to logo", () => {
    expect(comboToWtypeArgs("super+Return")).toEqual(["-M", "logo", "-k", "Return", "-m", "logo"]);
  });
  it("ignores empty input", () => {
    expect(comboToWtypeArgs("")).toEqual([]);
  });
});

describe("luaString", () => {
  it("escapes quotes, backslashes and newlines", async () => {
    const { luaString } = await import("./computer.ts");
    expect(luaString('say "hi"\\n\n')).toBe('"say \\"hi\\"\\\\n\\n"');
  });
});
