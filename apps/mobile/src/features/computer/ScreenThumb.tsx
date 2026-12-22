import { useClient, useGatewayStream } from "@open-bot/client/rpc/hooks";
import {
  defaultDisplay,
  desktopArg,
  loadComputerInfo,
  useComputerInfo,
  useComputerTarget,
} from "@open-bot/client/state/computer";
import type { ScreenFrame } from "@open-bot/contracts";
import { useIsFocused } from "@react-navigation/native";
import { Image } from "expo-image";
import { Monitor } from "lucide-react-native";
import { useEffect, useState } from "react";
import { AppState, Pressable, View } from "react-native";

import { cx, Icon, Spinner, Text } from "../../components/ui.tsx";
import { navigate } from "../../navigation.ts";
import { useColors } from "../../theme.ts";

const THUMB = { intervalMs: 1000, scale: 0.2, quality: 40 } as const;

/**
 * The bot details' live 16:10 preview (web's details ScreenThumb). Streams ~1 fps at low scale,
 * only while its screen is focused and the app is in the foreground; tap opens the Computer.
 */
export function ScreenThumb({
  botName,
  active = false,
  visible = true,
}: {
  botName: string;
  /** The bot is using computer tools right now (purple ring). */
  active?: boolean;
  /** Extra gate from the host (e.g. the section is scrolled into view). */
  visible?: boolean;
}) {
  const desktop = useComputerTarget((s) => s.desktop);
  const colors = useColors();
  const client = useClient();
  const focused = useIsFocused();
  const info = useComputerInfo((s) => s.info);
  const infoError = useComputerInfo((s) => s.error);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const [settled, setSettled] = useState(false);
  const [frame, setFrame] = useState<ScreenFrame | null>(null);
  const shown = visible && focused;

  useEffect(() => {
    if (client && shown) void loadComputerInfo();
  }, [client, shown]);

  // Don't start a capture for a sheet that's only animating past.
  useEffect(() => {
    const timer = setTimeout(() => setSettled(shown), shown ? 300 : 0);
    return () => clearTimeout(timer);
  }, [shown]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setForeground(s === "active"));
    return () => sub.remove();
  }, []);

  const streaming = shown && settled && foreground && info?.canCapture === true;
  const streamError = useGatewayStream({
    open: (c) =>
      streaming
        ? c["computer.screen"]({ ...desktopArg(), display: defaultDisplay(info), ...THUMB })
        : null,
    onItem: setFrame,
    deps: [streaming, info, desktop],
    retryMs: 4000,
  });

  const unavailable = info !== null && !info.canCapture;
  const label = unavailable
    ? "Screen capture is unavailable"
    : streamError
      ? "Can't show the screen"
      : !frame
        ? "Connecting…"
        : null;

  return (
    <View className="items-center gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={unavailable ? "Screen capture is unavailable" : "Open computer"}
        accessibilityHint={unavailable ? (info?.detail ?? undefined) : undefined}
        disabled={unavailable}
        onPress={() => navigate("Computer")}
        className={cx(
          "aspect-[16/10] w-full overflow-hidden rounded-xl bg-card active:opacity-85",
          active ? "border-[1.5px] border-purple" : "border-[0.5px] border-ink-15",
        )}
      >
        {frame && !streamError ? (
          <Image
            source={{ uri: `data:${frame.mime};base64,${frame.data}` }}
            accessibilityLabel={`${botName}'s screen`}
            contentFit="cover"
            transition={0}
            cachePolicy="none"
            style={{ position: "absolute", inset: 0 }}
          />
        ) : null}
        {label ? (
          <View className="absolute inset-0 items-center justify-center gap-2">
            {label === "Connecting…" && !infoError ? (
              <Spinner />
            ) : (
              <Icon icon={Monitor} size={20} color={colors.ink40} />
            )}
            <Text className="px-4 text-center text-[13px] leading-[18px] text-ink-40">
              {infoError && !info ? infoError : label}
            </Text>
          </View>
        ) : null}
      </Pressable>
      <Text className="max-w-full text-[14px] leading-[20px] text-ink-60" numberOfLines={1}>
        {botName}'s screen
      </Text>
    </View>
  );
}
