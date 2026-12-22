/**
 * Five-field cron schedules (minute hour day-of-month month day-of-week), evaluated in a time
 * zone. Supports `*`, numbers, ranges `a-b`, lists `a,b`, steps `*\/n` and `a-b/n`, and names
 * (jan…dec, sun…sat). Day of month and day of week follow cron: when both are restricted, a day
 * matching either runs.
 */
const FIELDS = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  {
    min: 1,
    max: 12,
    names: ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"],
  },
  { min: 0, max: 7, names: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] },
] as const;

export interface CronSchedule {
  readonly minute: ReadonlySet<number>;
  readonly hour: ReadonlySet<number>;
  readonly dom: ReadonlySet<number>;
  readonly month: ReadonlySet<number>;
  readonly dow: ReadonlySet<number>;
  readonly domAny: boolean;
  readonly dowAny: boolean;
}

/** Shortest allowed gap between runs. */
export const MIN_INTERVAL_MS = 5 * 60_000;

const value = (raw: string, field: (typeof FIELDS)[number]): number => {
  const names = "names" in field ? field.names : undefined;
  const named = names?.indexOf(raw.toLowerCase() as never) ?? -1;
  const n = named >= 0 ? named + field.min : Number(raw);
  if (!Number.isInteger(n) || n < field.min || n > field.max)
    throw new Error(`"${raw}" is out of range (${field.min}–${field.max})`);
  return n;
};

const parseField = (text: string, index: number): Set<number> => {
  const field = FIELDS[index]!;
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const [range = "", stepText] = part.split("/");
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) throw new Error(`bad step in "${part}"`);
    let lo: number = field.min;
    let hi: number = field.max;
    if (range !== "*") {
      const [a = "", b] = range.split("-");
      lo = value(a, field);
      hi = b === undefined ? (stepText === undefined ? lo : field.max) : value(b, field);
    }
    if (lo > hi) throw new Error(`"${part}" goes backwards`);
    for (let v = lo; v <= hi; v += step) out.add(index === 4 && v === 7 ? 0 : v);
  }
  return out;
};

export function parseCron(expression: string): CronSchedule {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5)
    throw new Error("A schedule has 5 fields: minute hour day-of-month month day-of-week.");
  const [m, h, dom, mon, dow] = parts.map((p, i) => parseField(p, i));
  return {
    minute: m!,
    hour: h!,
    dom: dom!,
    month: mon!,
    dow: dow!,
    domAny: parts[2] === "*",
    dowAny: parts[4] === "*",
  };
}

/** Wall-clock fields of `ms` in `timeZone`. */
const fields = (ms: number, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
  }).formatToParts(ms);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")),
  };
};

const dayMatches = (s: CronSchedule, day: number, weekday: number) => {
  if (s.domAny && s.dowAny) return true;
  if (s.domAny) return s.dow.has(weekday);
  if (s.dowAny) return s.dom.has(day);
  return s.dom.has(day) || s.dow.has(weekday);
};

/** The first run strictly after `afterMs`, in `timeZone`; null if none within ~4 years. */
export function nextRun(s: CronSchedule, afterMs: number, timeZone: string): number | null {
  let t = Math.floor(afterMs / 60_000) * 60_000 + 60_000;
  const limit = afterMs + 4 * 366 * 86_400_000;
  while (t < limit) {
    const f = fields(t, timeZone);
    if (!s.month.has(f.month) || !dayMatches(s, f.day, f.weekday)) {
      t += (24 * 60 - (f.hour * 60 + f.minute)) * 60_000; // next local midnight
      continue;
    }
    if (!s.hour.has(f.hour)) {
      t += (60 - f.minute) * 60_000; // next hour
      continue;
    }
    if (!s.minute.has(f.minute)) {
      t += 60_000;
      continue;
    }
    return t;
  }
  return null;
}

/** Throws if the schedule never runs or can run sooner than every 5 minutes. */
export function validateCron(expression: string, timeZone: string, now = Date.now()): CronSchedule {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new Error(`Unknown time zone "${timeZone}".`);
  }
  const s = parseCron(expression);
  let t = nextRun(s, now, timeZone);
  if (t === null) throw new Error("That schedule never runs.");
  for (let i = 0; i < 24; i++) {
    const n = nextRun(s, t, timeZone);
    if (n === null) break;
    if (n - t < MIN_INTERVAL_MS) throw new Error("Runs must be at least 5 minutes apart.");
    t = n;
  }
  return s;
}
