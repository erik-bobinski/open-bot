import { useNavigation } from "@react-navigation/native";
import { ChevronLeft } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BAR_TEXT_GROWS, IconButton } from "../../components/ui.tsx";
import { openHome } from "../../navigation.ts";
import { Shade, SHADE_REACH } from "./Shade.tsx";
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

/** The row's height; the header is this plus the status bar. */
const ROW = 56;
export const useChatHeaderHeight = (): number => useSafeAreaInsets().top + ROW;

/**
 * Header: no rule, the bot (or the group) as a centred pill that opens its details, round buttons
 * either side. It floats over the chat, which scrolls underneath and fades out toward the top.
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
    <View
      className="absolute inset-x-0 top-0 z-10"
      style={{ paddingTop: insets.top }}
      pointerEvents="box-none"
    >
      <Shade edge="top" height={insets.top + ROW + SHADE_REACH} />
      <View
        className="flex-row items-center gap-1.5 px-2.5"
        style={{ height: ROW }}
        pointerEvents="box-none"
      >
        <BackButton />
        <View className="flex-1" pointerEvents="none" />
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
            <Text
              className="min-w-0 shrink text-[15px] font-medium"
              numberOfLines={1}
              maxFontSizeMultiplier={BAR_TEXT_GROWS}
            >
              {name}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
