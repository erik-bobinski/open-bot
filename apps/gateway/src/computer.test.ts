import { describe, expect, it } from "vite-plus/test";

describe("luaString", () => {
  it("escapes quotes, backslashes and newlines", async () => {
    const { luaString } = await import("./computer.ts");
    expect(luaString('say "hi"\\n\n')).toBe('"say \\"hi\\"\\\\n\\n"');
  });
});
