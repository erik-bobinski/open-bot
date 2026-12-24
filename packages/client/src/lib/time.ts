/** Timestamps from the gateway: seconds or milliseconds. */
const ms = (at: number) => (at < 1e12 ? at * 1000 : at);

/** "1:59 PM". */
export const clockTime = (at: number): string =>
  new Date(ms(at)).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Roster-style time: "1:59 PM", "Yesterday", "Monday", "Nov 3". */
export function shortTime(at: number, now = Date.now()): string {
  const d = new Date(ms(at));
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const t = d.getTime();
  if (t >= startOfToday) return clockTime(at);
  if (t >= startOfToday - 86_400_000) return "Yesterday";
  if (t >= startOfToday - 6 * 86_400_000)
    return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Transcript stamp: "Today 1:55 PM", "Yesterday 9:02 AM", "Mon, Nov 3 4:10 PM". */
export function stampTime(at: number, now = Date.now()): string {
  const d = new Date(ms(at));
  const time = clockTime(at);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (d.getTime() >= startOfToday) return `Today ${time}`;
  if (d.getTime() >= startOfToday - 86_400_000) return `Yesterday ${time}`;
  return `${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} ${time}`;
}

/** "just now", "5 minutes ago", "3 hours ago", "yesterday". */
export function relativeTime(at: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - ms(at)) / 60000));
  if (minutes === 0) return "just now";
  if (minutes < 60) return ago(minutes, "minute");
  if (minutes < 1440) return ago(Math.floor(minutes / 60), "hour");
  return ago(Math.floor(minutes / 1440), "day");
}

// Hermes (the phone app's engine) has no Intl.RelativeTimeFormat: fall back to English there.
const relativeFormat =
  typeof Intl !== "undefined" && typeof Intl.RelativeTimeFormat === "function"
    ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })
    : null;

function ago(n: number, unit: "minute" | "hour" | "day"): string {
  if (relativeFormat) return relativeFormat.format(-n, unit);
  if (unit === "day" && n === 1) return "yesterday";
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}

/** Short countdown for an expiry: "in about a minute", "in 7 min". */
export function shortTimeUntil(at: number, now = Date.now()): string {
  const min = Math.max(0, Math.round((ms(at) - now) / 60000));
  return min <= 1 ? "in about a minute" : `in ${min} min`;
}
