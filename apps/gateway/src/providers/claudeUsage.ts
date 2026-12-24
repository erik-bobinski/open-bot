import type { AgentUsage } from "@open-bot/contracts";

/**
 * Claude's subscription limits (Settings → Usage), from one of two places:
 * - Claude Code itself, which knows them when it's signed in to a subscription;
 * - a program of yours (OPEN_BOT_CLAUDE_USAGE, docs/architecture.md), for Claude through a proxy:
 *   Claude Code can't see past it, and there can be several accounts behind it.
 */
type Windows = AgentUsage["windows"];

const LABELS: Record<string, string> = {
  five_hour: "5-hour limit",
  seven_day: "Weekly limit",
  seven_day_opus: "Weekly limit · Opus",
  seven_day_sonnet: "Weekly limit · Sonnet",
};

const objects = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter((v) => v !== null && typeof v === "object") : [];

const window = (label: string, usedPercent: unknown, resetsAt: unknown, now: number): Windows => {
  if (typeof usedPercent !== "number") return [];
  const at = typeof resetsAt === "string" ? Date.parse(resetsAt) : resetsAt;
  const reset = typeof at === "number" && Number.isFinite(at) ? at : null;
  // It has reset since this was looked at.
  if (reset !== null && reset <= now) return [{ label, usedPercent: 0, resetsAt: null }];
  return [{ label, usedPercent, resetsAt: reset }];
};

/** What Claude Code's `/usage` knows; none when the login isn't a subscription's. */
export const reportedWindows = (limits: unknown, now = Date.now()): Windows => {
  if (limits === null || typeof limits !== "object") return [];
  const all = limits as Record<string, { utilization?: unknown; resets_at?: unknown } | null>;
  return [
    ...Object.entries(LABELS).flatMap(([key, label]) =>
      window(label, all[key]?.utilization, all[key]?.resets_at, now),
    ),
    ...objects(all.model_scoped).flatMap((m) =>
      window(`Weekly limit · ${String(m.display_name)}`, m.utilization, m.resets_at, now),
    ),
  ];
};

/**
 * What OPEN_BOT_CLAUDE_USAGE printed: `[{ "name": "Work", "windows": [{ "label": "5-hour limit",
 * "usedPercent": 26, "resetsAt": "2027-01-31T18:00:00Z" }] }]`, one for each account. Null when it's
 * something else.
 */
export const printedWindows = (text: string, now = Date.now()): Windows | null => {
  let accounts: ReadonlyArray<Record<string, unknown>>;
  try {
    accounts = objects(JSON.parse(text));
  } catch {
    return null;
  }
  const windows = accounts.flatMap((account) =>
    objects(account.windows).flatMap((w) => {
      const label = String(w.label ?? "Limit");
      const name = accounts.length > 1 && account.name ? `${String(account.name)} · ` : "";
      return window(`${name}${label}`, w.usedPercent, w.resetsAt, now);
    }),
  );
  return windows.length ? windows : null;
};
