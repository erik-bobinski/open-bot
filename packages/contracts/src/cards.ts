/**
 * Cards: what a bot shows instead of describing it (a delivery, a price, a build, an event). A bot
 * calls `show_card` and the chat draws the card from that call's reply, so a card needs no event of
 * its own: an app from before cards just has one more step in the activity fold.
 *
 * Plain functions rather than a Schema: the bots' tool server checks cards too, and it starts with
 * every session, without Effect.
 */
export const CARD_TONES = ["neutral", "good", "warn", "bad"] as const;
export type CardTone = (typeof CARD_TONES)[number];

export interface CardStatus {
  readonly text: string;
  readonly tone: CardTone;
}
export interface CardItem {
  readonly title: string;
  readonly detail: string;
  readonly tone: CardTone;
  readonly url: string;
}
export interface Card {
  /** Where it's from: "Amazon", "amazon.com" (its logo is looked up by that). */
  readonly source: { readonly name: string; readonly site: string };
  readonly title: string;
  readonly subtitle: string;
  readonly detail: string;
  readonly status: CardStatus | null;
  /** Steps in order, and the index of the one it's at. `failed`: stuck there. */
  readonly progress: {
    readonly steps: ReadonlyArray<string>;
    readonly current: number;
    readonly failed: boolean;
  } | null;
  readonly fields: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly items: ReadonlyArray<CardItem>;
  /** Values over time, oldest first (a price, a load), drawn as a line. */
  readonly trend: ReadonlyArray<number>;
  readonly links: ReadonlyArray<{ readonly label: string; readonly url: string }>;
}

/** A card is read back from a tool's reply, which is cut at 4000 characters. */
const MAX_JSON = 3600;

const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const list = (v: unknown): ReadonlyArray<unknown> => (Array.isArray(v) ? v : []);
const text = (v: unknown, max: number): string => {
  const s = typeof v === "string" || typeof v === "number" ? String(v) : "";
  const line = s.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
const tone = (v: unknown): CardTone => CARD_TONES.find((t) => t === v) ?? "neutral";
/** Only links a browser opens: a card can't run anything. */
const link = (v: unknown): string => {
  const s = typeof v === "string" ? v.trim() : "";
  return /^https?:\/\/[^\s"'<>]+$/i.test(s) && s.length <= 500 ? s : "";
};
const site = (v: unknown): string =>
  /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i
    .exec(typeof v === "string" ? v.trim() : "")?.[1]
    ?.toLowerCase() ?? "";

/** A card from what a bot passed. Long text is shortened; throws, saying why, if it can't be one. */
export function parseCard(value: unknown): Card {
  const v = record(value);
  const source = record(v.source);
  const progress = record(v.progress);
  const steps = list(progress.steps)
    .map((s) => text(s, 24))
    .filter(Boolean)
    .slice(0, 6);
  const at = progress.current;
  const current = typeof at === "number" ? Math.round(at) : steps.indexOf(text(at, 24));
  const card: Card = {
    source: { name: text(source.name, 40), site: site(source.site) },
    title: text(v.title, 120),
    subtitle: text(v.subtitle, 200),
    detail: text(v.detail, 200),
    status: text(record(v.status).text, 30)
      ? { text: text(record(v.status).text, 30), tone: tone(record(v.status).tone) }
      : null,
    progress:
      steps.length >= 2
        ? {
            steps,
            current: Math.min(steps.length - 1, Math.max(0, current)),
            failed: progress.failed === true,
          }
        : null,
    fields: list(v.fields)
      .map((f) => ({ label: text(record(f).label, 30), value: text(record(f).value, 80) }))
      .filter((f) => f.label && f.value)
      .slice(0, 6),
    items: list(v.items)
      .map((i) => ({
        title: text(record(i).title, 90),
        detail: text(record(i).detail, 90),
        tone: tone(record(i).tone),
        url: link(record(i).url),
      }))
      .filter((i) => i.title)
      .slice(0, 8),
    trend: list(v.trend)
      .filter((n): n is number => typeof n === "number" && Number.isFinite(n))
      .slice(-30),
    links: list(v.links)
      .map((l) => ({ label: text(record(l).label, 30), url: link(record(l).url) }))
      .filter((l) => l.label && l.url)
      .slice(0, 3),
  };
  if (!card.source.name) throw new Error('A card needs source.name, e.g. "Amazon".');
  if (!card.title) throw new Error("A card needs a title: the one thing to know.");
  if (steps.length >= 2 && current < 0)
    throw new Error("progress.current must be one of progress.steps.");
  if (JSON.stringify(card).length > MAX_JSON)
    throw new Error("That's too much for one card. Show fewer items or shorter links.");
  return card;
}

const SHOWN = "Shown to the user as a card:\n";

/** What `show_card` answers: the chat draws the card from this (`shownCard`). */
export const cardReply = (card: Card): string => `${SHOWN}${JSON.stringify(card)}`;

/** The card in a `show_card` reply; null when it isn't one (it was refused, or cut short). */
export function shownCard(reply: string | null): Card | null {
  const at = reply?.indexOf(SHOWN) ?? -1;
  if (!reply || at < 0) return null;
  try {
    return parseCard(JSON.parse(reply.slice(at + SHOWN.length)));
  } catch {
    return null;
  }
}
