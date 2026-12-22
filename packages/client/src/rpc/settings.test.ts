import { describe, expect, it } from "vite-plus/test";

import { normalizeUrl } from "./settings.ts";

describe("normalizeUrl", () => {
  it("takes the gateway's address however it's pasted", () => {
    for (const pasted of [
      "https://home.example:8448",
      " https://home.example:8448/ ",
      "home.example:8448",
      "https://home.example:8448/#thread=44b9a8f6",
      "https://home.example:8448/?x=1#token=abc",
    ])
      expect(normalizeUrl(pasted)).toBe("https://home.example:8448");
  });
  it("keeps http, and a path in front of the gateway", () => {
    expect(normalizeUrl("http://127.0.0.1:4773/")).toBe("http://127.0.0.1:4773");
    expect(normalizeUrl("https://home.example/bots/")).toBe("https://home.example/bots");
    expect(normalizeUrl("  ")).toBe("");
  });
});
