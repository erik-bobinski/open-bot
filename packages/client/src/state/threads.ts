import { LATER_EVENTS, type ThreadEventEnvelope, type ThreadStreamItem } from "@open-bot/contracts";
import { create } from "zustand";

import { call } from "../rpc/gateway.ts";
import {
  emptyThreadView,
  reduceThread,
  reduceThreadAll,
  type ThreadView,
} from "./threadReducer.ts";

/** Reduced chat state per thread, kept across navigation so revisits resume from `lastSeq`. */
export const useThreadViews = create<Readonly<Record<string, ThreadView>>>(() => ({}));

/**
 * Opening a chat replays only its recent part (`threads.subscribe` with `tail`); scrolling up
 * fetches older pages of this size (`threads.history`).
 */
export const HISTORY_TAIL = 300;
export const HISTORY_PAGE = 300;

/**
 * Every event received per thread, oldest first, so an older page can be put in front and the
 * view rebuilt in order (the reducer only folds forward).
 */
const logs = new Map<string, ThreadEventEnvelope[]>();

export const getThreadView = (threadId: string): ThreadView =>
  useThreadViews.getState()[threadId] ?? emptyThreadView(threadId);

export const applyThreadItem = (threadId: string, item: ThreadStreamItem): void => {
  if (item._tag === "Event") {
    const log = logs.get(threadId) ?? [];
    log.push(item.envelope);
    logs.set(threadId, log);
  }
  useThreadViews.setState((s) => ({
    [threadId]: reduceThread(s[threadId] ?? emptyThreadView(threadId), item),
  }));
};

/** Marks the view as replaying again (a fresh subscription is about to start). */
export const markUnsynchronized = (threadId: string): void =>
  useThreadViews.setState((s) => {
    const view = s[threadId];
    return view ? { [threadId]: { ...view, synchronized: false } } : {};
  });

export const forgetThreadView = (threadId: string): void => {
  logs.delete(threadId);
  useThreadViews.setState((s) => {
    const { [threadId]: _removed, ...rest } = s;
    return rest;
  }, true);
};

const setLoadingOlder = (threadId: string, loadingOlder: boolean) =>
  useThreadViews.setState((s) => {
    const view = s[threadId];
    return view ? { [threadId]: { ...view, loadingOlder } } : {};
  });

/**
 * Fetches the page before what's loaded and rebuilds the view with it in front. Resolves to whether
 * there's more of the chat now.
 */
export async function loadOlder(threadId: string, limit = HISTORY_PAGE): Promise<boolean> {
  const view = getThreadView(threadId);
  if (view.firstSeq <= 1 || view.loadingOlder || !view.synchronized) return false;
  setLoadingOlder(threadId, true);
  try {
    const page = await call((c) =>
      c["threads.history"]({
        threadId,
        beforeSeq: view.firstSeq,
        limit,
        knows: LATER_EVENTS,
      }),
    );
    const current = getThreadView(threadId);
    // Dropped (chat deleted) or another fetch already went further back while this one ran.
    if (!useThreadViews.getState()[threadId] || current.firstSeq <= page.firstSeq) return false;
    const log = [
      ...page.events.filter((e) => e.seq < current.firstSeq),
      ...(logs.get(threadId) ?? []),
    ];
    logs.set(threadId, log);
    const rebuilt = reduceThreadAll(
      emptyThreadView(threadId),
      log.map((envelope) => ({ _tag: "Event" as const, envelope })),
    );
    useThreadViews.setState({
      [threadId]: {
        ...rebuilt,
        lastSeq: Math.max(rebuilt.lastSeq, current.lastSeq),
        synchronized: current.synchronized,
        firstSeq: page.firstSeq,
        loadingOlder: false,
      },
    });
    return true;
  } catch {
    return false; // Scrolling up again retries.
  } finally {
    setLoadingOlder(threadId, false);
  }
}
