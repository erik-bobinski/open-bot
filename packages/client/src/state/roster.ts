import type { Bot, Group, Thread } from "@open-bot/contracts";
import { create } from "zustand";

import { isBoolean, readJson, writeJson } from "../lib/storage.ts";
import { sortBots } from "./activity.ts";

const KEY = "open-bot.pinned";
const ORDER_KEY = "open-bot.order";
const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === "string");

export const usePinned = create<{ ids: readonly string[] }>(() => ({
  ids: readJson(KEY, [], isIdList),
}));

/**
 * The order the user arranged the roster in (bot ids, top to bottom). Empty until they first
 * move a bot; until then the roster is most recently active first.
 */
export const useBotOrder = create<{ ids: readonly string[] }>(() => ({
  ids: readJson(ORDER_KEY, [], isIdList),
}));

export function togglePin(botId: string) {
  const { ids } = usePinned.getState();
  const next = ids.includes(botId) ? ids.filter((id) => id !== botId) : [...ids, botId];
  usePinned.setState({ ids: next });
  writeJson(KEY, next);
}

/**
 * Pinned bots first, then the rest. Within each group: the user's arrangement once there is one
 * (bots it doesn't know yet, i.e. new ones, go first), otherwise most recently active first.
 */
export function rosterOrder(
  bots: readonly Bot[],
  threads: readonly Thread[],
  pinned: readonly string[],
  order: readonly string[] = useBotOrder.getState().ids,
) {
  return rosterRows(bots, threads, [], pinned, order).flatMap((r) => (r.bot ? [r.bot] : []));
}

/** A row of the roster: a bot (its chat), or a group chat. Both share one order and the pins. */
export type RosterRow =
  | { readonly id: string; readonly bot: Bot; readonly group?: undefined }
  | { readonly id: string; readonly group: Group; readonly bot?: undefined };

/** `rosterOrder` with the group chats among the bots. */
export function rosterRows(
  bots: readonly Bot[],
  threads: readonly Thread[],
  groups: readonly Group[],
  pinned: readonly string[],
  order: readonly string[] = useBotOrder.getState().ids,
): RosterRow[] {
  const updatedAt = new Map<string, number>(groups.map((g) => [g.id, g.updatedAt]));
  for (const thread of threads) {
    updatedAt.set(thread.botId, Math.max(updatedAt.get(thread.botId) ?? 0, thread.updatedAt));
  }
  const pin = new Set(pinned);
  const position = new Map(order.map((id, i) => [id, i]));
  const at = (r: RosterRow) => updatedAt.get(r.id) ?? r.bot?.updatedAt ?? 0;
  const recency = (a: RosterRow, b: RosterRow) => at(b) - at(a);
  const rows: RosterRow[] = [
    ...groups.map((group) => ({ id: group.id, group })),
    ...sortBots(bots).map((bot) => ({ id: bot.id, bot })),
  ];
  return rows.sort((a, b) => {
    const pinFirst = Number(pin.has(b.id)) - Number(pin.has(a.id));
    if (pinFirst) return pinFirst;
    const pa = position.get(a.id);
    const pb = position.get(b.id);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return 1; // b is new: it goes first
    if (pb !== undefined) return -1;
    return recency(a, b);
  });
}

const UNREAD_KEY = "open-bot.unreadOnly";
/** Whether the roster only shows chats with something to read, on this device. */
export const useUnreadOnly = create<{ on: boolean }>(() => ({
  on: readJson(UNREAD_KEY, false, isBoolean),
}));

export function setUnreadOnly(on: boolean) {
  useUnreadOnly.setState({ on });
  writeJson(UNREAD_KEY, on);
}

/** The rows to show, and how many aren't because of it. */
export function unreadRows(
  rows: readonly RosterRow[],
  isUnread: (row: RosterRow) => boolean,
  only: boolean,
): { readonly rows: readonly RosterRow[]; readonly hidden: number } {
  const shown = only ? rows.filter(isUnread) : rows;
  return { rows: shown, hidden: rows.length - shown.length };
}

/**
 * Saves a new arrangement. `roster` is the whole roster as currently shown (rosterOrder's
 * result); `group` is the bots that were rearranged, in their new order. They keep the roster's
 * slots they already had, so rearranging the pinned bots doesn't disturb the rest and vice versa.
 */
export function arrangeBots(roster: readonly string[], group: readonly string[]) {
  const members = new Set(group);
  let next = 0;
  const ids = roster.map((id) => (members.has(id) ? (group[next++] ?? id) : id));
  useBotOrder.setState({ ids });
  writeJson(ORDER_KEY, ids);
}

/** Moves one bot to `toIndex` within `group` (ids in their current order); see arrangeBots. */
export function moveBot(
  roster: readonly string[],
  group: readonly string[],
  botId: string,
  toIndex: number,
) {
  const rest = group.filter((id) => id !== botId);
  if (rest.length === group.length) return;
  const at = Math.max(0, Math.min(rest.length, toIndex));
  arrangeBots(roster, [...rest.slice(0, at), botId, ...rest.slice(at)]);
}
