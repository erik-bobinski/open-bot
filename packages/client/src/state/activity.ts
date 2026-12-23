import type { ActivityEvent, Bot, Mentionable, Thread, ThreadStatus } from "@open-bot/contracts";
import { useMemo } from "react";
import { create } from "zustand";

export interface ActivityState {
  readonly ready: boolean;
  readonly bots: Readonly<Record<string, Bot>>;
  readonly threads: Readonly<Record<string, Thread>>;
}

export const initialActivity: ActivityState = { ready: false, bots: {}, threads: {} };

const omit = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> => {
  const { [key]: _removed, ...rest } = record;
  return rest;
};

/** Pure reducer for the `activity.subscribe` feed. */
export function reduceActivity(state: ActivityState, event: ActivityEvent): ActivityState {
  switch (event._tag) {
    case "Snapshot":
      return {
        ready: true,
        bots: Object.fromEntries(event.bots.map((b) => [b.id, b])),
        threads: Object.fromEntries(event.threads.map((t) => [t.id, t])),
      };
    case "BotUpserted":
      return { ...state, bots: { ...state.bots, [event.bot.id]: event.bot } };
    case "BotDeleted": {
      const threads = Object.fromEntries(
        Object.entries(state.threads).filter(([, t]) => t.botId !== event.botId),
      );
      return { ...state, bots: omit(state.bots, event.botId), threads };
    }
    case "ThreadUpserted":
      return { ...state, threads: { ...state.threads, [event.thread.id]: event.thread } };
    case "ThreadDeleted":
      return { ...state, threads: omit(state.threads, event.threadId) };
  }
}

export const useActivity = create<ActivityState>(() => initialActivity);

export const applyActivity = (event: ActivityEvent): void =>
  useActivity.setState((s) => reduceActivity(s, event));

/**
 * The bots a bot's message can name: all but itself. The same list until a name changes, so
 * messages don't draw again whenever a bot does something.
 */
export function useOtherBots(ownId: string | undefined): ReadonlyArray<Mentionable> {
  const names = useActivity((s) =>
    JSON.stringify(
      Object.values(s.bots).flatMap((b) => (b.id === ownId ? [] : [{ id: b.id, name: b.name }])),
    ),
  );
  return useMemo(() => JSON.parse(names) as Mentionable[], [names]);
}

const STATUS_RANK: Record<ThreadStatus, number> = { waiting: 3, error: 2, running: 1, idle: 0 };

/** A bot's status is its most urgent thread's status. */
export function botStatus(threads: ReadonlyArray<Thread>): ThreadStatus {
  let best: ThreadStatus = "idle";
  for (const t of threads) if (STATUS_RANK[t.status] > STATUS_RANK[best]) best = t.status;
  return best;
}

export const sortBots = (bots: ReadonlyArray<Bot>): Bot[] =>
  [...bots].sort((a, b) => a.name.localeCompare(b.name) || a.createdAt - b.createdAt);

export const sortThreads = (threads: ReadonlyArray<Thread>): Thread[] =>
  [...threads].sort((a, b) => b.updatedAt - a.updatedAt);

/** A bot's conversations, most recently updated first. */
export const threadsOfBot = (threads: Readonly<Record<string, Thread>>, botId: string): Thread[] =>
  sortThreads(Object.values(threads).filter((t) => t.botId === botId));

/** One continuous chat per bot: the row and the click target are its latest conversation. */
export const latestThreadOfBot = (
  threads: Readonly<Record<string, Thread>>,
  botId: string,
): Thread | undefined => threadsOfBot(threads, botId)[0];
