import type { LibraryItem, MemoryNote } from "@open-bot/contracts";
import { useCallback, useEffect, useState } from "react";

import { call } from "../rpc/gateway.ts";
import { useChatNews } from "./chatNews.ts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A bot's memory as its Knowledge tab shows it: Profile (facts about you, shared by every
 * bot) and Rules (this bot's own notes). Bots write these themselves; people can add, edit and
 * forget them here.
 */
export function useBotMemory(botId: string) {
  const [notes, setNotes] = useState<ReadonlyArray<MemoryNote> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(
    () =>
      call((c) => c["memory.list"]({ botId }))
        .then((list) => {
          setNotes(list);
          setError(null);
        })
        .catch((e: unknown) => setError(message(e))),
    [botId],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const act = <T>(f: () => Promise<T>) => f().finally(() => void refresh());
  return {
    profile: notes?.filter((n) => n.botId === null) ?? null,
    rules: notes?.filter((n) => n.botId !== null) ?? null,
    error,
    refresh,
    save: (body: string, shared: boolean) =>
      act(() => call((c) => c["memory.save"]({ botId, body, shared }))),
    update: (id: string, body: string) =>
      act(() => call((c) => c["memory.update"]({ botId, id, body }))),
    forget: (id: string) => act(() => call((c) => c["memory.forget"]({ botId, id }))),
  };
}

/** Every file attached in the bot's chats (the details pane's Library tab). */
export function useBotLibrary(botId: string, visible = true) {
  const [items, setItems] = useState<ReadonlyArray<LibraryItem> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(
    () =>
      call((c) => c["library.list"]({ botId }))
        .then((list) => {
          setItems(list);
          setError(null);
        })
        .catch((e: unknown) => setError(message(e))),
    [botId],
  );
  const news = useChatNews(botId);
  useEffect(() => {
    if (!visible) return;
    void refresh();
  }, [refresh, visible, news]);
  return { items, error, refresh };
}

export type LibraryFilter = "all" | "media" | "files";

export const isMedia = (item: Pick<LibraryItem, "mimeType">) =>
  /^(image|video|audio)\//.test(item.mimeType);

/** Library groups: Today, This week, This month, then by month. */
export function libraryGroups(
  items: ReadonlyArray<LibraryItem>,
  now = Date.now(),
): Array<{ label: string; items: LibraryItem[] }> {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const today = day.getTime();
  const week = today - 6 * 86_400_000;
  const month = today - 29 * 86_400_000;
  const groups = new Map<string, LibraryItem[]>();
  for (const item of items) {
    const label =
      item.addedAt >= today
        ? "Today"
        : item.addedAt >= week
          ? "This week"
          : item.addedAt >= month
            ? "This month"
            : new Date(item.addedAt).toLocaleDateString(undefined, {
                month: "long",
                year: "numeric",
              });
    const list = groups.get(label) ?? [];
    list.push(item);
    groups.set(label, list);
  }
  return [...groups].map(([label, list]) => ({ label, items: list }));
}
