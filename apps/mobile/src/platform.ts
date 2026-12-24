import { useMuted } from "@open-bot/client/state/attention";
import { configurePlatform } from "@open-bot/client/platform";
import type { ConnectionSettings } from "@open-bot/client/rpc/settings";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";

import { currentThreadId, openHome, openThread } from "./navigation.ts";
import { syncPush } from "./push.ts";

/**
 * Wires the shared client to the phone: the gateway URL in app storage, the device token in the
 * Keychain / Keystore, the app's foreground state, local notifications and the badge.
 */
const URL_KEY = "open-bot.gatewayUrl";
const TOKEN_KEY = "open-bot.deviceToken";

const readUrl = (): string => {
  try {
    return globalThis.localStorage.getItem(URL_KEY) ?? "";
  } catch {
    return "";
  }
};

/** Web (Expo web, for development) has no Keychain: the token lives in localStorage there. */
const web = Platform.OS === "web";

const readToken = (): string => {
  try {
    if (web) return globalThis.localStorage.getItem(TOKEN_KEY) ?? "";
    return SecureStore.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
};

async function loadSettings(): Promise<ConnectionSettings | null> {
  const url = readUrl();
  const token = readToken();
  return url && token ? { url, token } : null;
}

async function saveSettings(settings: ConnectionSettings): Promise<void> {
  globalThis.localStorage.setItem(URL_KEY, settings.url);
  if (web) globalThis.localStorage.setItem(TOKEN_KEY, settings.token);
  else await SecureStore.setItemAsync(TOKEN_KEY, settings.token);
  // Just paired (or switched gateways): register for remote notifications there.
  void syncPush(settings);
}

/** Re-check remote notifications against the saved gateway (permission or token may have changed). */
export const refreshPush = () => void loadSettings().then((s) => syncPush(s));

/** Forgets the device token (Settings → Connection → Sign out of this gateway). */
export async function forgetToken(): Promise<void> {
  if (web) globalThis.localStorage.removeItem(TOKEN_KEY);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

async function deviceName(): Promise<string> {
  const name = Device.deviceName?.trim();
  if (name && name !== Device.modelName) return name;
  return Device.modelName ?? (Platform.OS === "ios" ? "iPhone" : "Android phone");
}

let notificationsAllowed = false;
async function canNotify(): Promise<boolean> {
  if (notificationsAllowed) return true;
  try {
    const current = await Notifications.getPermissionsAsync();
    const status =
      current.granted || !current.canAskAgain
        ? current
        : await Notifications.requestPermissionsAsync({
            ios: { allowAlert: true, allowBadge: true, allowSound: true },
          });
    // Only "granted" is remembered: a denial is re-checked next time, so turning notifications
    // on in iOS Settings takes effect without restarting the app.
    if (status.granted && !notificationsAllowed) refreshPush();
    if (status.granted) notificationsAllowed = true;
    return status.granted;
  } catch {
    return false;
  }
}

export function installMobilePlatform(): void {
  // Show banners while the app is open (the chat in question isn't on screen — see attention.ts).
  // A remote push that arrives while the app is open is left to the app's own banner (attention.ts),
  // which knows whether that chat is already on screen.
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const trigger = notification.request.trigger as { type?: string } | null;
      const remote = trigger?.type === "push";
      const show = !(remote && AppState.currentState === "active");
      return {
        shouldShowBanner: show,
        shouldShowList: show,
        shouldPlaySound: remote && show,
        shouldSetBadge: false,
      };
    },
  });
  // Tapping a notification opens its chat, including one that launched the app from closed
  // (openThread waits for navigation to be ready).
  const openFrom = (response: Notifications.NotificationResponse | null) => {
    const threadId = response?.notification.request.content.data?.threadId;
    if (typeof threadId === "string") openThread(threadId);
  };
  Notifications.addNotificationResponseReceivedListener(openFrom);
  try {
    openFrom(Notifications.getLastNotificationResponse());
    Notifications.clearLastNotificationResponse();
  } catch {
    // older native build
  }

  if (Platform.OS === "ios") {
    // Register on launch and whenever the app comes back (e.g. from turning notifications on or off
    // in iOS Settings); APNs may also rotate the token.
    refreshPush();
    AppState.addEventListener("change", (state) => {
      if (state === "active") refreshPush();
    });
    // The gateway only leaves out bots it knows are muted.
    useMuted.subscribe(refreshPush);
    Notifications.addPushTokenListener((token) => {
      void loadSettings().then((s) => syncPush(s, String(token.data)));
    });
  }

  configurePlatform({
    kind: "mobile",
    loadSettings,
    draftSettings: () => ({ url: readUrl(), token: readToken() }),
    saveSettings,
    defaultUrl: async () => process.env.EXPO_PUBLIC_GATEWAY_URL?.trim() || null,
    deviceName,
    isLooking: () => AppState.currentState === "active",
    setBadge: (count) => {
      void canNotify()
        .then((ok) => (ok ? Notifications.setBadgeCountAsync(count) : false))
        .catch(() => {});
    },
    notify: ({ title, body, threadId, id }) => {
      void canNotify()
        .then((ok) =>
          ok
            ? Notifications.scheduleNotificationAsync({
                // Same id as the gateway's push for this moment, so the phone shows just one.
                ...(id ? { identifier: id } : {}),
                content: { title, body, data: { threadId } },
                trigger: null,
              })
            : null,
        )
        .catch(() => {});
    },
    openThread,
    openHome,
    currentThreadId,
  });
}
