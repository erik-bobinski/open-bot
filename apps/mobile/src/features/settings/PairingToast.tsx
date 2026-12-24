import type { PairingRequest } from "@open-bot/contracts";
import { formatCode } from "@open-bot/client/rpc/pairing";
import { useAnswer, usePendingPairings } from "@open-bot/client/state/devices";
import { Laptop } from "lucide-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, Icon, Text } from "../../components/ui.tsx";
import { navigationRef } from "../../navigation.ts";
import { useColors } from "../../theme.ts";

/**
 * Web's PairingToast: "<device> wants to connect", its code to compare, and Approve, floating above
 * the app while a request waits. Hidden while Settings is open, where the request is already shown.
 * Mount once next to <ReconnectPill /> in the Shell.
 */
export function PairingToast() {
  const { pending, answer } = usePendingPairings(4000);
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
  return <PairingCard key={first.code} request={first} more={pending.length - 1} answer={answer} />;
}

function PairingCard({
  request,
  more,
  answer,
}: {
  request: PairingRequest;
  more: number;
  answer: (code: string, approve: boolean) => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const { ready, say } = useAnswer(request, answer);
  return (
    <Animated.View
      entering={FadeInUp.duration(200)}
      exiting={FadeOutUp.duration(150)}
      pointerEvents="box-none"
      className="absolute inset-x-4 items-center"
      style={{ top: insets.top + 64 }}
    >
      <View
        accessibilityRole="alert"
        className="w-full max-w-[340px] items-center rounded-[24px] border-[0.5px] border-line bg-elevated p-4 shadow-lg"
      >
        <View className="max-w-full flex-row items-center gap-2">
          <Icon icon={Laptop} size={18} color={colors.ink60} />
          <Text className="min-w-0 shrink text-[16px]" numberOfLines={1}>
            <Text className="text-[16px] font-medium">{request.name}</Text> wants to connect
          </Text>
        </View>
        <Text className="mt-1.5 font-mono text-[30px] leading-[38px] font-semibold">
          {formatCode(request.code)}
        </Text>
        <Text className="mt-1 text-center text-[14px] leading-[20px] text-ink-60">
          Approve it if it shows this code.{more ? ` ${more} more waiting.` : ""}
        </Text>
        <View className="mt-3.5 w-full flex-row gap-2">
          <Button className="flex-1" variant="tonal" disabled={!ready} onPress={() => say(false)}>
            Deny
          </Button>
          <Button className="flex-1" variant="primary" disabled={!ready} onPress={() => say(true)}>
            Approve
          </Button>
        </View>
      </View>
    </Animated.View>
  );
}
