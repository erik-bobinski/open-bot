import type { AgentUsage, UsageReport } from "@open-bot/contracts";
import { useEffect, useMemo, useState } from "react";

import { BlobAvatar, avatarColorVar } from "../../components/BlobAvatar.tsx";
import { cx, GroupLabel, Spinner } from "../../components/ui.tsx";
import { call } from "@open-bot/client/rpc/gateway";
import { errorText } from "@open-bot/client/state/actions";
import { sortBots, useActivity } from "@open-bot/client/state/activity";

const CARD = "rounded-2xl bg-card px-3.5 py-3.5 shadow-[inset_0_0_0_1px_var(--line-strong)]";

/** Usage: each agent's subscription limits and what each bot did. */
export function UsageSection() {
  const [report, setReport] = useState<UsageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    call((c) => c["usage.get"]())
      .then(setReport)
      .catch((e: unknown) => setError(errorText(e)));
  }, []);
  if (error) return <p className="pl-3.5 text-[14px] text-red">{error}</p>;
  if (!report)
    return (
      <div className="flex justify-center py-10 text-ink-40">
        <Spinner />
      </div>
    );
  return (
    <>
      <GroupLabel>Agents</GroupLabel>
      <div className="flex flex-col gap-3">
        {report.agents.map((agent) => (
          <AgentCard key={agent.kind} agent={agent} />
        ))}
      </div>
      <GroupLabel>Bots · last 14 days</GroupLabel>
      <BotsCard report={report} />
    </>
  );
}

const until = (ms: number | null) => {
  if (ms === null) return null;
  const mins = Math.max(0, Math.round((ms - Date.now()) / 60_000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
};

const compact = (n: number) =>
  new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);

function AgentCard({ agent }: { agent: AgentUsage }) {
  const total = agent.daily.reduce((n, d) => n + d.tokens, 0);
  return (
    <section aria-label={agent.label} className={CARD}>
      <div className="flex items-baseline gap-2">
        <span className="text-[15px] leading-[22px] font-medium">{agent.label}</span>
        {agent.plan ? (
          <span className="text-[14px] leading-[20px] text-ink-60">
            {agent.plan.charAt(0).toUpperCase() + agent.plan.slice(1)} plan
          </span>
        ) : null}
      </div>
      {agent.note && agent.windows.length === 0 ? (
        <p className="mt-0.5 text-[14px] leading-[20px] text-ink-60">{agent.note}</p>
      ) : null}
      {agent.windows.map((w) => {
        const pct = Math.max(0, Math.min(100, w.usedPercent));
        const reset = until(w.resetsAt);
        return (
          <div key={w.label} className="mt-3">
            <div className="flex items-baseline justify-between gap-3 text-[14px] leading-[20px]">
              <span>{w.label}</span>
              <span className="text-ink-60">
                <span className="font-medium text-ink tabular-nums">{Math.round(pct)}%</span> used
                {reset ? ` · resets in ${reset}` : ""}
              </span>
            </div>
            <div
              role="meter"
              aria-label={w.label}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-track"
            >
              <div
                className={cx(
                  "h-full rounded-full",
                  // The limit bar is luminous until it gets close.
                  pct >= 90 ? "bg-red" : pct >= 70 ? "bg-orange" : "bg-primary",
                )}
                style={{ width: `${Math.max(pct, 1.5)}%` }}
              />
            </div>
          </div>
        );
      })}
      {agent.daily.length > 0 ? (
        <div className="mt-4">
          <div className="mb-2 flex items-baseline justify-between gap-3 text-[14px] leading-[20px]">
            <span>Tokens per day</span>
            <span className="text-ink-60">
              <span className="font-medium text-ink tabular-nums">{compact(total)}</span> in{" "}
              {agent.daily.length} active days
            </span>
          </div>
          <Bars
            label={`${agent.label} tokens per day`}
            color="var(--blue)"
            points={agent.daily.map((d) => ({
              key: d.date,
              value: d.tokens,
              text: `${dayLabel(d.date)}: ${compact(d.tokens)} tokens`,
            }))}
            height={56}
          />
        </div>
      ) : null}
    </section>
  );
}

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

const lastDays = (n: number) => {
  const out: string[] = [];
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - (n - 1));
  for (let i = 0; i < n; i++) {
    out.push(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
    );
    d.setDate(d.getDate() + 1);
  }
  return out;
};

function BotsCard({ report }: { report: UsageReport }) {
  const botMap = useActivity((s) => s.bots);
  const days = useMemo(() => lastDays(14), []);
  const rows = useMemo(
    () =>
      sortBots(Object.values(botMap))
        .map((bot) => {
          const counts = new Map(
            report.bots.find((b) => b.botId === bot.id)?.days.map((d) => [d.date, d.turns]),
          );
          const points = days.map((date) => ({
            key: date,
            value: counts.get(date) ?? 0,
            text: `${dayLabel(date)}: ${counts.get(date) ?? 0} turns`,
          }));
          return { bot, points, total: points.reduce((n, p) => n + p.value, 0) };
        })
        .sort((a, b) => b.total - a.total),
    [botMap, report, days],
  );
  return (
    <div className={cx(CARD, "flex flex-col gap-3")}>
      {rows.map(({ bot, points, total }) => (
        <div key={bot.id} className="flex items-center gap-3">
          <BlobAvatar avatar={bot.avatar} size={28} state="still" seed={bot.id} />
          <div className="w-28 min-w-0 shrink-0">
            <div className="truncate text-[15px] leading-[22px]">{bot.name}</div>
            <div className="text-[14px] leading-[20px] text-ink-60 tabular-nums">
              {total === 1 ? "1 turn" : `${total} turns`}
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <Bars
              label={`${bot.name} turns per day`}
              color={avatarColorVar(bot.avatar.color)}
              points={points}
              height={32}
            />
          </div>
        </div>
      ))}
      {rows.length === 0 ? (
        <p className="py-2 text-center text-[14px] text-ink-60">No bots yet.</p>
      ) : null}
    </div>
  );
}

/** One-series daily columns: thin bars, rounded tops on the baseline, a tooltip per bar. */
function Bars({
  label,
  color,
  points,
  height,
}: {
  label: string;
  color: string;
  points: ReadonlyArray<{ key: string; value: number; text: string }>;
  height: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...points.map((p) => p.value));
  return (
    <div
      className="relative"
      role="img"
      aria-label={`${label}: ${points.map((p) => p.text).join(", ")}`}
    >
      <div
        className="flex items-end gap-[2px]"
        style={{ height }}
        onMouseLeave={() => setHover(null)}
      >
        {points.map((p, i) => (
          <div
            key={p.key}
            className="flex h-full min-w-0 flex-1 items-end"
            onMouseEnter={() => setHover(i)}
          >
            <div
              className="w-full rounded-t-[3px] transition-opacity"
              style={{
                height: p.value ? `${Math.max(4, (p.value / max) * 100)}%` : 2,
                background: p.value ? color : "var(--ink-10)",
                opacity: hover === null || hover === i ? 1 : 0.45,
              }}
            />
          </div>
        ))}
      </div>
      {hover !== null && points[hover] ? (
        <div
          className="pointer-events-none absolute -top-8 z-10 -translate-x-1/2 rounded-lg bg-elevated px-2 py-1 text-[13px] whitespace-nowrap shadow-pop"
          style={{ left: `${((hover + 0.5) / points.length) * 100}%` }}
        >
          {points[hover].text}
        </div>
      ) : null}
    </div>
  );
}
