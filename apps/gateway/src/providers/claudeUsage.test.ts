import { describe, expect, it } from "vite-plus/test";

import { printedWindows, reportedWindows } from "./claudeUsage.ts";

const NOW = Date.parse("2027-01-31T12:00:00Z");
const LATER = "2027-01-31T15:00:00Z";

describe("Claude's limits", () => {
  it("come from Claude Code when it knows them", () => {
    const limits = {
      five_hour: { utilization: 26, resets_at: LATER },
      seven_day: { utilization: 65, resets_at: null },
      seven_day_opus: null,
      seven_day_sonnet: { utilization: null, resets_at: LATER },
      model_scoped: [{ display_name: "Fable", utilization: 3, resets_at: LATER }],
    };
    expect(reportedWindows(limits, NOW)).toEqual([
      { label: "5-hour limit", usedPercent: 26, resetsAt: Date.parse(LATER) },
      { label: "Weekly limit", usedPercent: 65, resetsAt: null },
      { label: "Weekly limit · Fable", usedPercent: 3, resetsAt: Date.parse(LATER) },
    ]);
    expect(reportedWindows(null, NOW)).toEqual([]); // an API key, or a proxy
  });

  it("start over once the time to reset has passed", () => {
    const limits = { five_hour: { utilization: 97, resets_at: "2027-01-31T11:59:00Z" } };
    expect(reportedWindows(limits, NOW)).toEqual([
      { label: "5-hour limit", usedPercent: 0, resetsAt: null },
    ]);
  });

  it("can be printed by a program, for each account behind a proxy", () => {
    const account = (name: string, usedPercent: number) => ({
      name,
      windows: [{ label: "5-hour limit", usedPercent, resetsAt: LATER }],
    });
    const labels = (...accounts: ReadonlyArray<object>) =>
      printedWindows(JSON.stringify(accounts), NOW)?.map((w) => `${w.label} ${w.usedPercent}`);
    expect(labels(account("Work", 26), account("Home", 100))).toEqual([
      "Work · 5-hour limit 26",
      "Home · 5-hour limit 100",
    ]);
    expect(labels(account("Work", 26))).toEqual(["5-hour limit 26"]);
    for (const wrong of ["", "nope", "{}", "[]", '[{"windows":[{"label":"x"}]}]', "[null]"])
      expect(printedWindows(wrong, NOW), wrong).toBeNull();
  });
});
