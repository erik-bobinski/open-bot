import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { requestPairing } from "./pairing.ts";

const answer = (body: string) => vi.stubGlobal("fetch", async () => new Response(body));
afterEach(() => vi.unstubAllGlobals());

describe("requestPairing", () => {
  it("returns the gateway's ticket", async () => {
    const ticket = { requestId: "r", secret: "s", code: "ABC123", expiresAt: 1 };
    answer(JSON.stringify(ticket));
    expect(await requestPairing("https://gateway.example", "Phone")).toEqual(ticket);
  });

  it("says so when something else answers at the address", async () => {
    for (const body of ["<!doctype html><title>Router</title>", "null", '{"ok":true}']) {
      answer(body);
      await expect(requestPairing("https://router.example", "Phone")).rejects.toThrow(
        "isn't an open-bot gateway",
      );
    }
  });
});
