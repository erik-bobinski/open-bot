import type { Card, CardTone } from "@open-bot/contracts";
import { progressShare, progressTone, trendPath, useSiteIcon } from "@open-bot/client/state/cards";
import { ArrowUpRight, Check, X } from "lucide-react";
import { useState } from "react";

import { cx } from "../../components/ui.tsx";

const DOT: Record<CardTone, string> = {
  neutral: "bg-ink-40",
  good: "bg-green",
  warn: "bg-orange",
  bad: "bg-red",
};
const BADGE: Record<CardTone, string> = {
  neutral: "bg-field text-ink-60",
  good: "bg-green-soft text-green",
  warn: "bg-field text-orange",
  bad: "bg-red-soft text-red",
};
const FILL = { neutral: "bg-ink", good: "bg-green", bad: "bg-red" } as const;

/** What a bot shows with `show_card`: a delivery, a price, a build… (contracts/src/cards.ts). */
export function CardView({ card }: { card: Card }) {
  return (
    <article
      aria-label={`${card.source.name}: ${card.title}`}
      className="flex w-full max-w-[460px] flex-col gap-3.5 rounded-[20px] bg-bubble-bot p-4 text-[15px] leading-[22px]"
    >
      <header className="flex items-center gap-2.5">
        <SiteIcon name={card.source.name} site={card.source.site} />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium">{card.source.name}</span>
          {card.source.site ? (
            <span className="ml-1.5 text-[14px] text-ink-60">{card.source.site}</span>
          ) : null}
        </span>
        {card.status ? (
          <span
            className={cx(
              "shrink-0 rounded-full px-2 py-0.5 text-[13px] leading-[18px] font-medium",
              BADGE[card.status.tone],
            )}
          >
            {card.status.text}
          </span>
        ) : null}
      </header>
      <div className="flex flex-col gap-0.5">
        <h3 className="text-[17px] leading-6 font-semibold break-words">{card.title}</h3>
        {card.subtitle ? <p className="break-words text-ink-60">{card.subtitle}</p> : null}
        {card.detail ? (
          <p className="text-[14px] leading-[20px] break-words text-ink-40">{card.detail}</p>
        ) : null}
      </div>
      {card.progress ? <Progress progress={card.progress} /> : null}
      {card.trend.length > 1 ? <Trend values={card.trend} /> : null}
      {card.fields.length ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          {card.fields.map((f) => (
            <div key={f.label} className="min-w-0">
              <dt className="text-[13px] leading-[18px] text-ink-60">{f.label}</dt>
              <dd className="break-words">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {card.items.length ? (
        <ul className="-mx-2 flex flex-col">
          {card.items.map((item, i) => {
            const row = (
              <>
                <span className={cx("mt-1.5 size-2 shrink-0 rounded-full", DOT[item.tone])} />
                <span className="min-w-0 flex-1">
                  <span className="block break-words">{item.title}</span>
                  {item.detail ? (
                    <span className="block text-[14px] leading-[20px] break-words text-ink-60">
                      {item.detail}
                    </span>
                  ) : null}
                </span>
              </>
            );
            const look = "flex gap-2.5 rounded-xl px-2 py-1.5";
            return (
              <li key={i}>
                {item.url ? (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className={cx(look, "transition-colors hover:bg-hover")}
                  >
                    {row}
                    <ArrowUpRight className="mt-0.5 size-4 shrink-0 text-ink-40" aria-hidden />
                  </a>
                ) : (
                  <div className={look}>{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {card.links.length ? (
        <div className="flex flex-wrap gap-2">
          {card.links.map((l) => (
            <a
              key={l.url}
              href={l.url}
              target="_blank"
              rel="noreferrer noopener"
              title={l.url}
              className="flex h-9 min-w-[40%] flex-1 items-center justify-center rounded-full bg-field px-4 font-medium whitespace-nowrap transition-colors hover:bg-pressed"
            >
              {l.label}
            </a>
          ))}
        </div>
      ) : null}
    </article>
  );
}

/** The site's own logo; its first letter until that's here, or when it has none. */
function SiteIcon({ name, site }: { name: string; site: string }) {
  const url = useSiteIcon(site);
  const [shown, setShown] = useState<string | null>(null);
  return (
    <span
      aria-hidden
      className="relative inline-flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-field text-[14px] font-semibold text-ink-60"
    >
      {shown === url && url ? null : name[0]?.toUpperCase()}
      {url ? (
        <img
          src={url}
          alt=""
          onLoad={() => setShown(url)}
          onError={() => setShown(null)}
          className={cx("absolute inset-0 size-full object-contain", shown !== url && "invisible")}
        />
      ) : null}
    </span>
  );
}

function Progress({ progress }: { progress: NonNullable<Card["progress"]> }) {
  const { steps, current } = progress;
  const tone = progressTone(progress);
  const End = tone === "good" ? Check : tone === "bad" ? X : null;
  return (
    <div
      role="progressbar"
      aria-valuemin={1}
      aria-valuemax={steps.length}
      aria-valuenow={current + 1}
      aria-valuetext={`${steps[current]}${progress.failed ? " (stuck)" : ""}`}
      className="flex flex-col gap-2 pt-1"
    >
      <div className="relative mx-2.5 h-1 rounded-full bg-track">
        <div
          className={cx("absolute inset-y-0 left-0 rounded-full", FILL[tone])}
          style={{ width: `${progressShare(progress) * 100}%` }}
        />
        {steps.map((step, i) => (
          <span
            key={step}
            className={cx(
              "absolute top-1/2 flex -translate-1/2 items-center justify-center rounded-full",
              i === current ? "size-5 ring-4 ring-bubble-bot" : "size-2",
              i <= current ? FILL[tone] : "bg-track",
            )}
            style={{ left: `${(i / (steps.length - 1)) * 100}%` }}
          >
            {i !== current ? null : End ? (
              <End className="size-3 text-bubble-bot [stroke-width:3]" aria-hidden />
            ) : (
              <span className="size-1.5 rounded-full bg-bubble-bot" />
            )}
          </span>
        ))}
      </div>
      {/* The first and last columns are half as wide, so every label is centered on its dot. */}
      <div
        className="mt-1 grid text-[13px] leading-[18px]"
        style={{
          gridTemplateColumns: steps
            .map((_, i) =>
              i === 0 || i === steps.length - 1 ? "minmax(0, 1fr)" : "minmax(0, 2fr)",
            )
            .join(" "),
        }}
      >
        {steps.map((step, i) => (
          <span
            key={step}
            className={cx(
              "flex justify-center px-1 text-center first:justify-start first:px-0 first:whitespace-nowrap last:justify-end last:px-0 last:whitespace-nowrap",
              i === current ? "font-medium text-ink" : "text-ink-40",
            )}
          >
            {step}
          </span>
        ))}
      </div>
    </div>
  );
}

function Trend({ values }: { values: ReadonlyArray<number> }) {
  const trend = trendPath(values, 400, 44);
  if (!trend) return null;
  return (
    <svg viewBox="-4 -5 408 54" className="w-full text-ink" role="img" aria-label="Trend">
      <path
        d={trend.path}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={trend.end.x} cy={trend.end.y} r="4" fill="currentColor" />
    </svg>
  );
}
