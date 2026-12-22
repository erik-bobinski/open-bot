import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const NOW = Date.UTC(2026, 10, 22, 12, 0, 0);
const MIN = 60_000;

describe("relativeTime", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("formats without Intl.RelativeTimeFormat (Hermes)", async () => {
    const { RelativeTimeFormat: _missing, ...rest } = Intl;
    vi.stubGlobal("Intl", rest);
    vi.resetModules();
    const { relativeTime } = await import("./time.ts");
    expect(relativeTime(NOW, NOW)).toBe("just now");
    expect(relativeTime(NOW - MIN, NOW)).toBe("1 minute ago");
    expect(relativeTime(NOW - 5 * MIN, NOW)).toBe("5 minutes ago");
    expect(relativeTime(NOW - 60 * MIN, NOW)).toBe("1 hour ago");
    expect(relativeTime(NOW - 3 * 60 * MIN, NOW)).toBe("3 hours ago");
    expect(relativeTime(NOW - 1440 * MIN, NOW)).toBe("yesterday");
    expect(relativeTime(NOW - 3 * 1440 * MIN, NOW)).toBe("3 days ago");
  });

  it("uses Intl.RelativeTimeFormat where it exists", async () => {
    const { relativeTime } = await import("./time.ts");
    expect(relativeTime(NOW - 5 * MIN, NOW)).toBe(
      new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(-5, "minute"),
    );
  });
});
