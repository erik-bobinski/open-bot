import { retryNow } from "@open-bot/client/rpc/gateway";
import { useConnection } from "@open-bot/client/state/connection";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable } from "react-native";
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../../components/ui.tsx";

/** Seconds until the next reconnect attempt, ticking. */
export function useRetryCountdown(): number | null {
  const nextRetryAt = useConnection((s) => s.nextRetryAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (nextRetryAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [nextRetryAt]);
  return nextRetryAt === null ? null : Math.max(0, Math.ceil((nextRetryAt - now) / 1000));
}

const GRACE_MS = 1500;

/**
 * Floating top-center "Reconnecting" pill. Brief blips (under ~1.5s) show
 * nothing. Tapping it retries immediately.
 */
export function ReconnectPill() {
  const status = useConnection((s) => s.status);
  const down = status === "reconnecting" || status === "connecting";
  const [show, setShow] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!down) return;
    const id = setTimeout(() => setShow(true), GRACE_MS);
    return () => {
      clearTimeout(id);
      setShow(false);
    };
  }, [down]);

  if (!show || !down) return null;
  return (
    <Animated.View
      entering={FadeInUp.duration(180)}
      exiting={FadeOutUp.duration(150)}
      pointerEvents="box-none"
      className="absolute inset-x-0 z-50 items-center"
      style={{ top: insets.top + 6 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Reconnecting. Tap to retry now."
        onPress={retryNow}
        className="h-10 flex-row items-center gap-2.5 rounded-full bg-computer-bar pr-4 pl-3 shadow-lg"
      >
        <ActivityIndicator size="small" color="rgba(255,255,255,0.8)" />
        <Text className="text-[14px] font-medium text-white">Reconnecting</Text>
      </Pressable>
    </Animated.View>
  );
}
