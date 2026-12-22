import { describe, expect, it } from "vite-plus/test";

import { nextRun, parseCron, validateCron } from "./cronSchedule.ts";

const ZONE = "Europe/London";
const at = (iso: string) => Date.parse(iso);
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

describe("cron schedules", () => {
  it("runs every 4 hours on the hour", () => {
    const s = parseCron("0 */4 * * *");
    // 10:30 in London in winter is 10:30Z; the next is 12:00, then 16:00.
    const first = nextRun(s, at("2026-11-30T10:30:00Z"), ZONE);
    expect(iso(first)).toBe("2026-11-30T12:00:00.000Z");
    expect(iso(nextRun(s, first!, ZONE))).toBe("2026-11-30T16:00:00.000Z");
  });

  it("runs weekdays at 8:00 in the given time zone", () => {
    const s = parseCron("0 8 * * mon-fri");
    // Friday 2026-12-04 09:00 local → Monday 2026-12-07 08:00 local.
    expect(iso(nextRun(s, at("2026-12-04T09:00:00Z"), ZONE))).toBe("2026-12-07T08:00:00.000Z");
  });

  it("follows daylight saving time", () => {
    // 2027-03-28: London moves from UTC to UTC+1, so 09:00 local is 08:00Z after it.
    const s = parseCron("0 9 * * *");
    expect(iso(nextRun(s, at("2027-03-27T10:00:00Z"), ZONE))).toBe("2027-03-28T08:00:00.000Z");
  });

  it("treats day-of-month and day-of-week as either", () => {
    const s = parseCron("0 12 1 * fri");
    // From Tue 2026-12-01 13:00: the next is Fri 12-04 at noon, before 1 Jan.
    expect(iso(nextRun(s, at("2026-12-01T13:00:00Z"), ZONE))).toBe("2026-12-04T12:00:00.000Z");
  });

  it("rejects bad or too-frequent schedules", () => {
    expect(() => validateCron("* * * * *", ZONE)).toThrow(/5 minutes/);
    expect(() => validateCron("*/2 * * * *", ZONE)).toThrow(/5 minutes/);
    expect(() => validateCron("0 25 * * *", ZONE)).toThrow(/out of range/);
    expect(() => validateCron("0 8 * *", ZONE)).toThrow(/5 fields/);
    expect(() => validateCron("0 8 30 feb *", ZONE)).toThrow(/never runs/);
    expect(() => validateCron("0 8 * * *", "Mars/Olympus")).toThrow(/time zone/);
    expect(() => validateCron("*/5 * * * *", ZONE)).not.toThrow();
  });
});
