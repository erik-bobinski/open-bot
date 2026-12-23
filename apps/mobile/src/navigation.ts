import { desktopFor, setComputerTarget } from "@open-bot/client/state/computer";
import { createNavigationContainerRef, StackActions } from "@react-navigation/native";
import { Keyboard } from "react-native";

/**
 * Screens. The roster is home; a bot's chat (or a group's: their ids work the same) is pushed on
 * top of it, and its details, the bot editor, the computer and settings come up as sheets /
 * screens over that.
 */
export type RootStackParams = {
  Home: undefined;
  Chat: { threadId: string };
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

/** The chat on screen (top of the stack, or under a sheet that's covering it). */
export function currentThreadId(): string | null {
  if (!navigationRef.isReady()) return null;
  const state = navigationRef.getRootState();
  if (!state) return null;
  for (let i = state.index; i >= 0; i--) {
    const route = state.routes[i];
    if (route?.name === "Chat") return (route.params as { threadId: string }).threadId;
  }
  return null;
}

/** A chat to open once navigation is up (a notification tap that launched the app). */
let pendingThread: string | null = null;

/** NavigationContainer's onReady. */
export function flushPendingNavigation(): void {
  const threadId = pendingThread;
  pendingThread = null;
  if (threadId) openThread(threadId);
}

/**
 * Opens a chat: replaces the current one, so Back always returns to the roster. From a sheet over
 * the chat itself, it goes back to it.
 */
export function openThread(threadId: string): void {
  if (!navigationRef.isReady()) {
    pendingThread = threadId;
    return;
  }
  const state = navigationRef.getRootState();
  const top = state?.routes[state.index];
  if (!state) return;
  if (top?.name === "Chat") {
    if ((top.params as { threadId: string }).threadId !== threadId)
      navigationRef.dispatch(StackActions.replace("Chat", { threadId }));
    return;
  }
  if (currentThreadId() === threadId) {
    navigationRef.dispatch(StackActions.popTo("Chat", { threadId }));
    return;
  }
  if (state.index > 0) navigationRef.dispatch(StackActions.popToTop());
  navigationRef.dispatch(StackActions.push("Chat", { threadId }));
}

export function openHome(): void {
  if (navigationRef.isReady() && (navigationRef.getRootState()?.index ?? 0) > 0)
    navigationRef.dispatch(StackActions.popToTop());
}

/** Chats open with `openThread`: from here one would land in a sheet of its own, over the last. */
export function navigate<K extends Exclude<keyof RootStackParams, "Chat">>(
  ...args: undefined extends RootStackParams[K]
    ? [screen: K, params?: RootStackParams[K]]
    : [screen: K, params: RootStackParams[K]]
): void {
  if (!navigationRef.isReady()) return;
  // Sheets and the computer are presented modally, and iOS refocuses whatever input had the
  // keyboard when they close (the roster's search, the composer), popping the keyboard back up
  // unasked. Dropping focus first leaves nothing to restore.
  if (args[0] !== "Home") Keyboard.dismiss();
  // oxlint-disable-next-line typescript/no-explicit-any -- the overloads above keep callers typed
  (navigationRef.navigate as (...a: any[]) => void)(...args);
}

/** Open the computer on a bot's desktop: its own, or the host's (docs/bot-desktops.md). */
export function openComputerFor(bot: Parameters<typeof desktopFor>[0]) {
  setComputerTarget(desktopFor(bot));
  navigate("Computer");
}
