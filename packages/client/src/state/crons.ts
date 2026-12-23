import type { CronWithRuns } from "@open-bot/contracts";
import { useCallback, useEffect, useState } from "react";

import { call } from "../rpc/gateway.ts";
import { useChatNews } from "./chatNews.ts";

/**
 * A bot's crons for its details: loaded on open, whenever something happens in its chat (it set one
 * up, or one ran) and every 30 s while shown.
 * Bots create them when asked in chat; people pause, test, edit (by asking) or delete them.
 */
export function useBotCrons(botId: string, visible = true) {
  const [crons, setCrons] = useState<ReadonlyArray<CronWithRuns> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(
    () =>
      call((c) => c["crons.list"]({ botId }))
        .then((list) => {
          setCrons(list);
          setError(null);
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))),
    [botId],
  );
  const news = useChatNews(botId);
  useEffect(() => {
    if (!visible) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [refresh, visible, news]);
  const act = (f: () => Promise<unknown>) => f().finally(() => void refresh());
  return {
    crons,
    error,
    refresh,
    setActive: (cronId: string, active: boolean) =>
      act(() => call((c) => c["crons.setActive"]({ cronId, active }))),
    test: (cronId: string) => act(() => call((c) => c["crons.test"]({ cronId }))),
    remove: (cronId: string) => act(() => call((c) => c["crons.delete"]({ cronId }))),
  };
}

/** Chat messages that start an ask. */
export const ADD_CRON_PROMPT = "Set up a cron to ";
export const editCronPrompt = (name: string) => `Edit your cron "${name}": `;

/** "Mon, Dec 1, 4:00 PM" in the cron's time zone. */
export const cronTime = (ms: number | null, timeZone: string) =>
  ms === null
    ? "—"
    : new Date(ms).toLocaleString(undefined, {
        timeZone,
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });

/** "in 3h", "in 12m", "now". */
export const untilLabel = (ms: number | null) => {
  if (ms === null) return null;
  const mins = Math.round((ms - Date.now()) / 60_000);
  if (mins <= 0) return "now";
  if (mins < 60) return `in ${mins}m`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `in ${hours}h` : `in ${Math.round(hours / 24)}d`;
};

export const RUN_STATUS_LABEL = { running: "Running", done: "Done", failed: "Failed" } as const;
