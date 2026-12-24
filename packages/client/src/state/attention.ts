import type { Bot, Group, Thread } from "@open-bot/contracts";
import { create } from "zustand";

import { markdownPreview } from "../lib/preview.ts";
import { isNumberRecord, readJson, writeJson } from "../lib/storage.ts";
import { useActivity, type ActivityState } from "./activity.ts";
import { groupStatus, groupTitle, useGroups, type GroupsState } from "./groups.ts";
import { platform } from "../platform.ts";

/**
 * "Needs input" without a section: unread dots (client-side, from each thread's
 * `lastSeq` vs the last seq this device saw) and desktop notifications on state changes.
 */
export type SeenMap = Readonly<Record<string, number>>;

/** First run: everything that already exists counts as seen. Later: drop deleted threads. */
export function seedSeen(
  seen: SeenMap | null,
  threads: ReadonlyArray<Pick<Thread, "id" | "lastSeq">>,
): SeenMap {
  if (seen === null) return Object.fromEntries(threads.map((t) => [t.id, t.lastSeq]));
  const alive = new Set(threads.map((t) => t.id));
  return Object.fromEntries(Object.entries(seen).filter(([id]) => alive.has(id)));
}

export function markSeenIn(seen: SeenMap, threadId: string, seq: number): SeenMap {
  return (seen[threadId] ?? -1) >= seq ? seen : { ...seen, [threadId]: seq };
}

/** What the user should notice: quiet cron runs don't count (older gateways: everything). */
export const visibleSeq = (thread: Pick<Thread, "lastSeq" | "lastVisibleSeq">): number =>
  thread.lastVisibleSeq ?? thread.lastSeq;

export const isUnread = (
  thread: Pick<Thread, "id" | "lastSeq" | "lastVisibleSeq">,
  seen: SeenMap,
): boolean => visibleSeq(thread) > (seen[thread.id] ?? 0);

export type Attention =
  | { readonly kind: "waiting"; readonly title: string; readonly body: string }
  | { readonly kind: "finished"; readonly title: string; readonly body: string };

/**
 * What (if anything) deserves a desktop notification when a thread changes. A `muted` bot only speaks
 * up when it's waiting for the user.
 */
export function attentionFor(
  prev: Thread | undefined,
  next: Thread,
  bot: Pick<Bot, "name"> | undefined,
  muted = false,
): Attention | null {
  if (!prev) return null;
  const name = bot?.name ?? "Your bot";
  if (prev.status !== "waiting" && next.status === "waiting") {
    return { kind: "waiting", title: `${name} is waiting for you`, body: "Permission required" };
  }
  if (
    !muted &&
    prev.status === "running" &&
    (next.status === "idle" || next.status === "error") &&
    // A cron run with nothing to report finishes quietly: events, but nothing visible.
    !(next.lastSeq > prev.lastSeq && visibleSeq(next) === visibleSeq(prev))
  ) {
    return {
      kind: "finished",
      title: name,
      // When it failed, that's the reason.
      body:
        markdownPreview(next.lastMessagePreview) ||
        (next.status === "error" ? "The last turn failed." : "Finished."),
    };
  }
  return null;
}

/**
 * The same for a group chat: every bot's message counts (like any group chat), and someone waiting
 * on an approval. `muted` groups only speak up for the latter.
 */
export function groupAttentionFor(
  prev: Group | undefined,
  next: Group,
  bots: Readonly<Record<string, Pick<Bot, "name">>>,
  muted: boolean,
): Attention | null {
  if (!prev) return null;
  const title = groupTitle(next, bots);
  if (groupStatus(prev) !== "waiting" && groupStatus(next) === "waiting") {
    const who = next.turns.find((t) => t.phase === "waiting")?.botId ?? "";
    return {
      kind: "waiting",
      title,
      body: `${bots[who]?.name ?? "A bot"} is waiting for you`,
    };
  }
  if (muted || next.lastSpeakerId === null || next.lastVisibleSeq <= prev.lastVisibleSeq)
    return null;
  if (
    next.lastMessagePreview === prev.lastMessagePreview &&
    next.lastSpeakerId === prev.lastSpeakerId
  )
    return null; // something else happened (a card, a notice)
  return {
    kind: "finished",
    title,
    body: `${bots[next.lastSpeakerId]?.name ?? "A bot"}: ${markdownPreview(next.lastMessagePreview)}`,
  };
}

// ── muted bots and groups (this device) ───────────────────────────────────────────────
/** Its name is from when only groups could be. */
const MUTED_KEY = "open-bot.mutedGroups";
export const useMuted = create<{ ids: readonly string[] }>(() => ({
  ids: readJson(
    MUTED_KEY,
    [],
    (v): v is string[] => Array.isArray(v) && v.every((id) => typeof id === "string"),
  ),
}));
/** `id`: a bot's or a group's. */
export function toggleMuted(id: string): void {
  const { ids } = useMuted.getState();
  const next = ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
  useMuted.setState({ ids: next });
  writeJson(MUTED_KEY, next);
}

// ── store ────────────────────────────────────────────────────────────────────
const SEEN_KEY = "open-bot.seen";

interface SeenState {
  readonly seen: SeenMap;
  /** False until the first snapshot seeded the map on this device. */
  readonly initialized: boolean;
}

const stored = readJson<Record<string, number> | null>(
  SEEN_KEY,
  null,
  (v): v is Record<string, number> | null => v === null || isNumberRecord(v),
);

export const useSeen = create<SeenState>(() => ({
  seen: stored ?? {},
  initialized: stored !== null,
}));

const persist = (seen: SeenMap) => writeJson(SEEN_KEY, seen);

export function markSeen(threadId: string, seq: number): void {
  const { seen } = useSeen.getState();
  const next = markSeenIn(seen, threadId, seq);
  if (next === seen) return;
  useSeen.setState({ seen: next });
  persist(next);
}

/** The user is looking at the app right now (not just has it open in a background tab). */
export const userIsLooking = (): boolean => {
  try {
    return platform().isLooking();
  } catch {
    return false;
  }
};

/**
 * Back to unread, counted from the last thing that shows as unread: quiet events after it (a cron
 * run with nothing to report, a bot joining a group) would leave the chat read.
 */
export function markUnread(thread: Pick<Thread, "id" | "lastSeq" | "lastVisibleSeq">): void {
  const seen = { ...useSeen.getState().seen, [thread.id]: visibleSeq(thread) - 1 };
  useSeen.setState({ seen });
  persist(seen);
}

let watching = false;

/** Starts seeding unread state and sending notifications from the activity feed. Idempotent. */
export function startAttentionWatcher(): void {
  if (watching) return;
  watching = true;
  let lastBadge = -1;
  /** Everything with an unread dot. */
  const chats = () => [
    ...Object.values(useActivity.getState().threads),
    ...Object.values(useGroups.getState().groups),
  ];
  /** Set on this device's first run: chats that already exist count as seen. */
  let firstRun = false;
  const notify = (attention: Attention, threadId: string, seq: number) => {
    if (platform().currentThreadId() === threadId && userIsLooking()) return;
    try {
      platform().notify({
        title: attention.title,
        body: attention.body,
        threadId,
        id: `${threadId}:${seq}`,
      });
    } catch {
      // Notifications are best-effort.
    }
  };
  const syncBadge = () => {
    if (!useActivity.getState().ready || !useSeen.getState().initialized) return;
    const count = chats().filter((chat) => isUnread(chat, useSeen.getState().seen)).length;
    if (lastBadge === count) return;
    lastBadge = count;
    try {
      platform().setBadge(count);
    } catch {
      // Badges are best-effort.
    }
  };
  useSeen.subscribe(syncBadge);
  let prev: ActivityState = useActivity.getState();
  useActivity.subscribe((state) => {
    const before = prev;
    prev = state;
    if (!state.ready) return;
    const threads = Object.values(state.threads);

    if (!before.ready) {
      // Fresh snapshot (first load or reconnect).
      const { seen, initialized } = useSeen.getState();
      firstRun = !initialized;
      // Until the groups are in, ids it doesn't know may be theirs: keep them.
      const seeded =
        initialized && !useGroups.getState().ready
          ? seen
          : seedSeen(initialized ? seen : null, chats());
      useSeen.setState({ seen: seeded, initialized: true });
      persist(seeded);
      return;
    }

    if (Object.keys(before.threads).some((id) => !state.threads[id])) {
      const seen = seedSeen(useSeen.getState().seen, chats());
      useSeen.setState({ seen });
      persist(seen);
    }

    for (const thread of threads) {
      const old = before.threads[thread.id];
      if (old === thread) continue;
      const muted = useMuted.getState().ids.includes(thread.botId);
      const attention = attentionFor(old, thread, state.bots[thread.botId], muted);
      if (attention) notify(attention, thread.id, visibleSeq(thread));
    }
    syncBadge();
  });

  let prevGroups: GroupsState = useGroups.getState();
  useGroups.subscribe((state) => {
    const before = prevGroups;
    prevGroups = state;
    const { bots } = useActivity.getState();
    const groups = Object.values(state.groups);
    if (!before.ready && state.ready && firstRun) for (const g of groups) markSeen(g.id, g.lastSeq);
    if (before.ready)
      for (const group of groups) {
        const old = before.groups[group.id];
        if (old === group) continue;
        const muted = useMuted.getState().ids.includes(group.id);
        const attention = groupAttentionFor(old, group, bots, muted);
        if (attention) notify(attention, group.id, group.lastVisibleSeq);
      }
    syncBadge();
  });
}
