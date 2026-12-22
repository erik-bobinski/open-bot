import type { ProviderStatus } from "@open-bot/contracts";
import { describe, expect, it } from "vite-plus/test";

import { detailBesideStatus } from "./botForm.ts";

const status = (over: Partial<ProviderStatus>): ProviderStatus => ({
  kind: "antigravity",
  label: "Antigravity",
  installed: true,
  version: "1.0.0",
  authenticated: false,
  detail: "",
  models: [],
  ...over,
});

describe("detailBesideStatus", () => {
  it("drops a lead that repeats the Not signed in badge", () => {
    expect(
      detailBesideStatus(
        status({ detail: "Not signed in — run `agy` once on the gateway host to sign in" }),
      ),
    ).toBe("Run `agy` once on the gateway host to sign in");
    expect(
      detailBesideStatus(
        status({ detail: "Not logged in — run `codex login` on the gateway host" }),
      ),
    ).toBe("Run `codex login` on the gateway host");
  });

  it("leaves other details alone", () => {
    expect(detailBesideStatus(status({ authenticated: true, detail: "Google account" }))).toBe(
      "Google account",
    );
    expect(detailBesideStatus(status({ installed: false, detail: "agy not found on PATH" }))).toBe(
      "agy not found on PATH",
    );
    expect(detailBesideStatus(status({ detail: "Not signed in" }))).toBe("Not signed in");
  });
});
