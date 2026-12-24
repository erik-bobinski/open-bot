import { type Bot, type Group, type SearchHit, searchWords } from "@open-bot/contracts";
import { useEffect, useState } from "react";
import { create } from "zustand";

import { platform } from "../platform.ts";
import { call } from "../rpc/gateway.ts";
import { useActivity } from "./activity.ts";
import { useConnection } from "./connection.ts";
import { groupTitle, useGroups } from "./groups.ts";
import { loadOlder } from "./threads.ts";
import type { ThreadView } from "./threadReducer.ts";

const NONE: ReadonlyArray<SearchHit> = [];
/** One letter is in every message. */
const SHORTEST = 2;

/** A message that was found, with the chat it's in: a bot's, or a group. */
export interface Found {
  readonly hit: SearchHit;
  readonly bot: Bot | undefined;
  readonly group: Group | undefined;
  readonly title: string;
  /** What was said, after who said it when that isn't plain. */
  readonly line: string;
}

/** Messages with every word of `query` in them, in any chat, newest first. */
export function useMessageSearch(query: string): Found[] {
  const hits = useHits(query);
  const { bots, threads } = useActivity();
  const groups = useGroups((s) => s.groups);
  return hits.flatMap((hit) => {
    const group = groups[hit.threadId];
    const bot = bots[threads[hit.threadId]?.botId ?? ""];
    if (!group && !bot) return []; // deleted since
    const by =
      hit.botId === undefined
        ? "You"
        : group || hit.botId !== bot?.id
          ? bots[hit.botId]?.name
          : undefined;
    return {
      hit,
      bot,
      group,
      title: group ? groupTitle(group, bots) : bot!.name,
      line: by ? `${by}: ${hit.text}` : hit.text,
    };
  });
}

function useHits(query: string): ReadonlyArray<SearchHit> {
  const client = useConnection((s) => s.client);
  const can = useConnection((s) => s.serverInfo?.search === true);
  const wanted = can && client && query.trim().length >= SHORTEST ? query.trim() : "";
  const [hits, setHits] = useState(NONE);
  useEffect(() => {
    if (!wanted) return;
    let stale = false;
    const timer = setTimeout(() => {
      void call((c) => c["threads.search"]({ query: wanted })).then(
        (found) => stale || setHits(found),
        () => stale || setHits(NONE),
      );
    }, 120);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [wanted]);
  return wanted ? hits : NONE;
}

/** Text in runs, the ones that match what was searched for marked. */
export function matches(text: string, query: string): { text: string; match: boolean }[] {
  const words = searchWords(query).sort((a, b) => b.length - a.length);
  if (!words.length) return [{ text, match: false }];
  const any = new RegExp(
    `(${words.map((w) => w.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|")})`,
    "iu",
  );
  return text
    .split(any)
    .map((run, i) => ({ text: run, match: i % 2 === 1 }))
    .filter((run) => run.text);
}

/** The message a chat should open at, until it's on screen. */
export const useGoTo = create<{ readonly hit: SearchHit | null }>(() => ({ hit: null }));

export const openHit = (hit: SearchHit): void => {
  useGoTo.setState({ hit });
  platform().openThread(hit.threadId);
};

const arrived = () => useGoTo.setState({ hit: null });

/**
 * Takes a chat a step closer to the message it should open at. `show` scrolls to it and says
 * whether it's there; when it isn't yet, the history up to it is fetched, and this runs again.
 */
export function goTo(hit: SearchHit, view: ThreadView, show: () => boolean): void {
  if (!view.synchronized || view.loadingOlder) return;
  if (show() || view.firstSeq <= hit.seq) return arrived();
  void loadOlder(hit.threadId, view.firstSeq - hit.seq + 20).then((more) => more || arrived());
}
