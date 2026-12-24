import { Check } from "lucide-react-native";
import type { ComponentProps } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import Animated from "react-native-reanimated";

import { useColors } from "../theme.ts";
import { BAR_TEXT_GROWS, Icon, Text, type MenuItem } from "./ui.tsx";

const DIVIDER = 17;
const PADDING = 10;

export const menuHeight = (items: ReadonlyArray<MenuItem>, row: number): number =>
  items.length * row + items.filter((item) => item.divider).length * DIVIDER + 2 * PADDING;

/** Its words grow with the phone's text size, up to a point, and it with them. */
export const useMenuWidth = (width: number): number =>
  width * Math.max(1, Math.min(useWindowDimensions().fontScale, BAR_TEXT_GROWS));

/** The card with a menu's rows, wherever it floats. It scrolls when it's given less than its height. */
export function MenuCard({
  items,
  row,
  onPick,
  style,
}: {
  items: ReadonlyArray<MenuItem>;
  /** A row's height. */
  row: number;
  onPick: (item: MenuItem) => void;
  style: ComponentProps<typeof Animated.View>["style"];
}) {
  const colors = useColors();
  return (
    <Animated.View
      className="absolute overflow-hidden rounded-[32px] border-[0.5px] border-line-strong bg-elevated shadow-lg"
      style={style}
    >
      <ScrollView
        bounces={false}
        // With the keyboard open, the first tap would only close that.
        keyboardShouldPersistTaps="always"
        contentContainerStyle={{ paddingVertical: PADDING }}
      >
        {items.map((item) => (
          <View key={item.key}>
            {item.divider ? (
              <View style={{ height: DIVIDER }} className="justify-center px-6">
                <View className="h-px bg-line-strong" />
              </View>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{
                disabled: item.disabled === true,
                ...(item.checked === undefined ? {} : { selected: item.checked }),
              }}
              disabled={item.disabled}
              onPress={() => onPick(item)}
              style={[{ height: row }, item.disabled && { opacity: 0.4 }]}
              className="flex-row items-center gap-3 px-6 active:bg-pressed"
            >
              {item.icon ? (
                <Icon
                  icon={item.icon}
                  size={20}
                  color={item.destructive ? colors.red : colors.ink}
                />
              ) : null}
              <Text
                className={item.destructive ? "flex-1 text-[17px] text-red" : "flex-1 text-[17px]"}
                numberOfLines={1}
                maxFontSizeMultiplier={BAR_TEXT_GROWS}
              >
                {item.label}
              </Text>
              {item.checked ? <Icon icon={Check} size={18} color={colors.ink} /> : null}
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </Animated.View>
  );
}
