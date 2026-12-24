import type { ReactNode } from "react";
import { View } from "react-native";

import { BAR_TEXT_GROWS, Text } from "./ui.tsx";

/** The top of a sheet: a round button on the left, its name in the middle, maybe more on the right. */
export function SheetHeader({
  title,
  left,
  children,
}: {
  title?: string;
  left: ReactNode;
  children?: ReactNode;
}) {
  return (
    <View className="h-[68px] flex-row items-center gap-2 px-4 pt-1">
      {left}
      <View className="flex-1" />
      {children}
      {title ? (
        <View
          pointerEvents="none"
          className="absolute inset-x-[72px] top-1 bottom-0 items-center justify-center"
        >
          <Text
            accessibilityRole="header"
            className="text-[17px] font-medium"
            numberOfLines={1}
            maxFontSizeMultiplier={BAR_TEXT_GROWS}
          >
            {title}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
