import { useNavigation } from "@react-navigation/native";
import { ChevronLeft } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { IconButton } from "../../components/ui.tsx";
import { openHome } from "../../navigation.ts";
import { Text } from "./Text.tsx";

export function BackButton() {
  const navigation = useNavigation();
  return (
    <IconButton
      label="Back to chats"
      icon={ChevronLeft}
      size={26}
      round
      onPress={() => (navigation.canGoBack() ? navigation.goBack() : openHome())}
    />
  );
}

/**
 * Header: no rule, the bot (or the group) as a centred pill that opens its details,
 * round buttons either side.
 */
export function ChatHeader({
  name,
  avatar,
  onDetails,
  children,
}: {
  name: string;
  avatar: (pressed: boolean) => ReactNode;
  onDetails: () => void;
  /** Buttons on the right. */
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const [pressed, setPressed] = useState(false);
  return (
    <View className="bg-panel" style={{ paddingTop: insets.top }}>
      <View className="h-14 flex-row items-center gap-1.5 px-2.5">
        <BackButton />
        <View className="flex-1" />
        {children}
        <View
          className="absolute inset-x-[64px] top-0 bottom-0 items-center justify-center"
          pointerEvents="box-none"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name}. Show details`}
            onPress={onDetails}
            onPressIn={() => setPressed(true)}
            onPressOut={() => setPressed(false)}
            // Header pill: elevated, a fine ring, floating on a soft shadow.
            className="h-10 max-w-full flex-row items-center gap-2 rounded-full border-[0.5px] border-line-strong bg-elevated py-2 pr-3.5 pl-2 shadow-md active:bg-elevated-hover"
          >
            {avatar(pressed)}
            <Text className="min-w-0 shrink text-[15px] font-medium" numberOfLines={1}>
              {name}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
