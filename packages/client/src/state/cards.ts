import type { Card } from "@open-bot/contracts";

import { normalizeUrl } from "../rpc/settings.ts";
import { useConnection } from "./connection.ts";

/** A site's own logo, by way of the gateway (its /site-icon route); null when there's no site. */
export function useSiteIcon(site: string): string | null {
  const settings = useConnection((s) => s.settings);
  if (!site || !settings) return null;
  return `${normalizeUrl(settings.url)}/site-icon/${encodeURIComponent(site)}?token=${encodeURIComponent(settings.token)}`;
}

/** How far a card's steps have come, 0 to 1: the last step is all the way. */
export const progressShare = (progress: NonNullable<Card["progress"]>): number =>
  progress.current / (progress.steps.length - 1);

/** The colour a card's progress is drawn in: moving is plain ink, only the ends have a colour. */
export const progressTone = (
  progress: NonNullable<Card["progress"]>,
): "good" | "bad" | "neutral" =>
  progress.failed ? "bad" : progress.current === progress.steps.length - 1 ? "good" : "neutral";

/** A trend as an SVG path in a `width` by `height` box, and where its last value is. */
export function trendPath(
  values: ReadonlyArray<number>,
  width: number,
  height: number,
): { readonly path: string; readonly end: { readonly x: number; readonly y: number } } | null {
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const points = values.map((v, i) => ({
    x: (i / (values.length - 1)) * width,
    y: span === 0 ? height / 2 : height - ((v - low) / span) * height,
  }));
  return {
    path: points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(""),
    end: points.at(-1)!,
  };
}
