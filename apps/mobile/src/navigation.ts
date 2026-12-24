import { isString, readJson, writeJson } from "@open-bot/client/lib/storage";
import { currentRows } from "@open-bot/client/state/actions";
import { latestThreadOfBot, useActivity } from "@open-bot/client/state/activity";
import { desktopFor, setComputerTarget } from "@open-bot/client/state/computer";
import { createNavigationContainerRef, StackActions } from "@react-navigation/native";
import { Keyboard } from "react-native";
import { create } from "zustand";

/**
 * Screens. The chat (a bot's, or a group's: their ids work the same) and the chat list beside it are
 * one, at the bottom; details, the bot editor, the computer and settings come up as sheets / screens
 * over that.
 */
export type RootStackParams = {
  Main: undefined;
  BotDetails: { botId: string; view?: "info" | "settings"; rename?: boolean };
  CreateBot: undefined;
  /** `draft`: what the new group's composer starts with. */
  NewGroup: { memberIds?: ReadonlyArray<string>; draft?: string } | undefined;
  GroupSettings: { groupId: string; rename?: boolean };
  GroupDetails: { groupId: string };
  Computer: { tab?: "screen" | "terminal" } | undefined;
  Settings: { section?: SettingsSection } | undefined;
};

export type SettingsSection =
  | "connection"
  | "devices"
  | "providers"
  | "appearance"
  | "notifications"
  | "about"
  | "chat"
  | "usage"
  | "permissions"
  | "apps"
  | "vault";

export const navigationRef = createNavigationContainerRef<RootStackParams>();

const LAST_KEY = "open-bot.lastChat";
/** What the main screen shows: the chat that's open, and whether the chat list is beside it. */
export const useShown = create<{ readonly threadId: string | null; readonly drawer: boolean }>(
  () => ({
    // The one you were in last. When it's gone since, the main screen picks another.
    threadId: readJson<string | null>(LAST_KEY, null, (v) => v === null || isString(v)),
    drawer: false,
  }),
);

export const setDrawer = (drawer: boolean): void => useShown.setState({ drawer });

/** The chat on screen (or under a sheet or the chat list that's covering it). */
export const currentThreadId = (): string | null => useShown.getState().threadId;

/** Closes the sheets, once there are any (a notification tap can be what launched the app). */
function closeSheets(): void {
  if (navigationRef.isReady() && (navigationRef.getRootState()?.index ?? 0) > 0)
    navigationRef.dispatch(StackActions.popToTop());
}

/** Opens a chat, in place of the one that was. */
export function openThread(threadId: string): void {
  show(threadId);
  setDrawer(false);
  closeSheets();
}

/** To the chat list. */
export function openHome(): void {
  setDrawer(true);
  closeSheets();
}

function show(threadId: string): void {
  writeJson(LAST_KEY, threadId);
  useShown.setState({ threadId });
}

/**
 * The open chat's bot or group is about to be deleted: another chat takes its place, without closing the
 * chat list or any sheets. When there's no other, it's left to what comes after deleting.
 */
export function leaveBot(id: string): void {
  const { threads } = useActivity.getState();
  const open = currentThreadId();
  if (!open || (open !== id && threads[open]?.botId !== id)) return;
  for (const row of currentRows()) {
    const next = row.group ? row.id : latestThreadOfBot(threads, row.id)?.id;
    if (row.id !== id && next) return show(next);
  }
}

export function navigate<K extends keyof RootStackParams>(
  ...args: undefined extends RootStackParams[K]
    ? [screen: K, params?: RootStackParams[K]]
    : [screen: K, params: RootStackParams[K]]
): void {
  if (!navigationRef.isReady()) return;
  // Sheets and the computer are presented modally, and iOS refocuses whatever input had the
  // keyboard when they close (the roster's search, the composer), popping the keyboard back up
  // unasked. Dropping focus first leaves nothing to restore.
  Keyboard.dismiss();
  // oxlint-disable-next-line typescript/no-explicit-any -- the overloads above keep callers typed
  (navigationRef.navigate as (...a: any[]) => void)(...args);
}

/** Open the computer on a bot's desktop: its own, or the host's (docs/bot-desktops.md). */
export function openComputerFor(bot: Parameters<typeof desktopFor>[0]) {
  setComputerTarget(desktopFor(bot));
  navigate("Computer");
}
