import { usePendingPairings } from "@open-bot/client/state/devices";
import { Laptop } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, Text } from "../../components/ui.tsx";
import { navigate, navigationRef } from "../../navigation.ts";

/**
 * Web's PairingToast: "<device> wants to connect · Review", floating above the app while a
 * pairing request waits (polled every 30s, like web). Hidden while Settings is open, where the
 * request is already shown. Mount once next to <ReconnectPill /> in the Shell.
 */
export function PairingToast() {
  const { pending } = usePendingPairings(30000);
  const insets = useSafeAreaInsets();
  const [inSettings, setInSettings] = useState(false);
  useEffect(() => {
    const update = () =>
      setInSettings(
        navigationRef.isReady() &&
          (navigationRef.getRootState()?.routes ?? []).some((r) => r.name === "Settings"),
      );
    update();
    return navigationRef.addListener("state", update);
  }, []);
  const first = pending[0];
  if (!first || inSettings) return null;
  return (
    <Animated.View
      entering={FadeInDown.duration(200)}
      exiting={FadeOutDown.duration(150)}
      pointerEvents="box-none"
      className="absolute inset-x-4 items-center"
      style={{ bottom: insets.bottom + 24 }}
    >
      <View
        accessibilityRole="alert"
        className="max-w-[520px] flex-row items-center gap-3 rounded-full bg-computer-bar py-1.5 pr-1.5 pl-4 shadow-lg"
      >
        <Icon icon={Laptop} size={18} color="rgba(255,255,255,0.8)" />
        <Text className="min-w-0 shrink text-[15px] text-white" numberOfLines={1}>
          <Text className="text-[15px] font-medium text-white">{first.name}</Text> wants to connect
          {pending.length > 1 ? ` (+${pending.length - 1} more)` : ""}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Review ${first.name}'s request`}
          onPress={() => navigate("Settings", { section: "devices" })}
          className="h-8 justify-center rounded-full bg-white px-3.5 active:opacity-80"
        >
          <Text className="text-[15px] font-medium text-[#141414]">Review</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}
