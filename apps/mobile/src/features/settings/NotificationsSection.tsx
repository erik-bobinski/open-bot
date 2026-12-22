import * as Notifications from "expo-notifications";
import { useIsFocused } from "@react-navigation/native";
import { useCallback, useEffect, useState } from "react";
import { ChevronRight } from "lucide-react-native";
import { AppState, Linking, Platform, View } from "react-native";

import { Button, Icon, Row, RowCard, Text } from "../../components/ui.tsx";
import { refreshPush } from "../../platform.ts";
import { type PushState, usePushState } from "../../push.ts";
import { useColors } from "../../theme.ts";
import { Dot, Note, SettingsPage } from "./parts.tsx";

export type NotificationPermission = "granted" | "denied" | "undetermined" | "unavailable";

/** The OS permission, re-read whenever the app comes back (e.g. from iOS Settings). */
export function useNotificationPermission() {
  const focused = useIsFocused();
  const [state, setState] = useState<{ status: NotificationPermission; canAsk: boolean } | null>(
    null,
  );
  const read = useCallback(async () => {
    if (Platform.OS === "web") {
      setState({ status: "unavailable", canAsk: false });
      return;
    }
    try {
      const p = await Notifications.getPermissionsAsync();
      setState({
        status: p.granted ? "granted" : p.status === "undetermined" ? "undetermined" : "denied",
        canAsk: p.canAskAgain,
      });
    } catch {
      setState({ status: "unavailable", canAsk: false });
    }
  }, []);
  useEffect(() => {
    if (!focused) return;
    const first = setTimeout(() => void read(), 0);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void read();
    });
    return () => {
      clearTimeout(first);
      sub.remove();
    };
  }, [focused, read]);
  const request = async () => {
    try {
      await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      });
    } catch {
      // read() below reports what we ended up with
    }
    await read();
    refreshPush();
  };
  return { state, request };
}

export const permissionLabel = (status: NotificationPermission | undefined): string =>
  status === "granted"
    ? "On"
    : status === "denied"
      ? "Off"
      : status === "undetermined"
        ? "Not set"
        : status === "unavailable"
          ? "Unavailable"
          : "";

const openSettings = () => void Linking.openSettings().catch(() => {});

/** The footnote: whether news also reaches the phone when Open Bot is closed. */
const pushNote = (push: PushState, permission: NotificationPermission | undefined): string => {
  if (Platform.OS !== "ios" || permission !== "granted")
    return "Notifications only arrive while Open Bot is open and connected to your gateway.";
  switch (push.kind) {
    case "on":
      return "Crons with news also reach this iPhone when it's locked or Open Bot is closed. Tap one to open its chat.";
    case "gateway-not-set-up":
      return "Your gateway can't send notifications to a closed app yet (it needs an Apple push key), so they only arrive while Open Bot is open.";
    case "error":
      return `Notifications only arrive while Open Bot is open: ${push.detail}`;
    default:
      return "Notifications only arrive while Open Bot is open and connected to your gateway.";
  }
};

export function NotificationsSection() {
  const { state, request } = useNotificationPermission();
  const status = state?.status;
  const colors = useColors();
  const push = usePushState((s) => s.state);
  return (
    <SettingsPage title="Notifications">
      <RowCard className="mt-4">
        <Row
          title="Notifications"
          description={
            status === "granted"
              ? "A banner and the app badge when a bot finishes, fails or needs your OK in a chat you're not looking at."
              : status === "denied"
                ? "Turned off for Open Bot. Turn them on in Settings to hear when a bot finishes or needs you."
                : status === "unavailable"
                  ? "This device can't show notifications."
                  : "Get a banner when a bot finishes, fails or needs your OK in a chat you're not looking at."
          }
        >
          {status ? (
            <View className="flex-row items-center gap-1.5">
              <Dot ok={status === "granted"} />
              <Text className="text-[15px] text-ink-60">{permissionLabel(status)}</Text>
            </View>
          ) : null}
        </Row>
        {status === "undetermined" || (status === "denied" && state?.canAsk) ? (
          <View className="px-4 py-3">
            <Button variant="primary" onPress={() => void request()}>
              Allow notifications
            </Button>
          </View>
        ) : status === "granted" || status === "denied" ? (
          <Row
            title={Platform.OS === "ios" ? "Open iOS Settings" : "Open system settings"}
            description="Sounds, banners and badges for Open Bot."
            onPress={openSettings}
          >
            <Icon icon={ChevronRight} size={18} color={colors.ink30} />
          </Row>
        ) : null}
      </RowCard>
      <Note className="mt-2">{pushNote(push, status)}</Note>
    </SettingsPage>
  );
}
