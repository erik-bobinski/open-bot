import { clockTime } from "@open-bot/client/lib/time";
import { Reply } from "lucide-react-native";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { ScrollView, View, type ScrollViewProps } from "react-native";
import { Gesture, GestureDetector, type GestureType } from "react-native-gesture-handler";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { Icon } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { tick } from "./MessageActions.tsx";
import { Text } from "./Text.tsx";

/**
 * Swipes in a chat: a message to the right to reply to it, all of it to the left for the times. Both
 * need a clearly sideways start, so scrolling up and down never turns into one.
 */
const START = 12;
const NOT = 10;

/** The swipes around something: what scrolls sideways itself goes before them. */
const Around = createContext<ReadonlyArray<GestureType>>([]);

const BACK = { duration: 180, easing: Easing.out(Easing.cubic) };

// ── to the left: the times ───────────────────────────────────────────────────
/** How far the chat goes. The list is this much wider than the screen, with the times out there. */
export const TIMES = 78;

export function SwipeForTimes({ children }: { children: ReactNode }) {
  const moved = useSharedValue(0);
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX(-START)
        .failOffsetX(NOT)
        .failOffsetY([-NOT, NOT])
        .onUpdate((e) => {
          moved.set(Math.max(-TIMES, Math.min(0, e.translationX + START)));
        })
        .onFinalize(() => {
          moved.set(withTiming(0, BACK));
        }),
    [moved],
  );
  const around = useMemo(() => [pan], [pan]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: moved.get() }] }));
  return (
    <Around value={around}>
      <GestureDetector gesture={pan}>
        <Animated.View className="flex-1" style={[{ marginRight: -TIMES }, style]}>
          {children}
        </Animated.View>
      </GestureDetector>
    </Around>
  );
}

/** When a message was sent, beside it and past the edge of the screen. */
export function SentAt({ at }: { at: number }) {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute inset-y-0 items-end justify-center"
      style={{ right: -TIMES, width: TIMES }}
    >
      <Text className="text-[12px] text-ink-40" numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {clockTime(at)}
      </Text>
    </View>
  );
}

// ── to the right: reply ──────────────────────────────────────────────────────
/** How far a message goes, and how far is enough. */
const FULL = 60;
const ENOUGH = 48;

export function SwipeToReply({
  onReply,
  disabled,
  children,
}: {
  /** The same one every time: a new one lets go of a swipe under way. */
  onReply: () => void;
  disabled: boolean;
  children: ReactNode;
}) {
  const colors = useColors();
  const outer = useContext(Around);
  const moved = useSharedValue(0);
  const armed = useSharedValue(false);
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .activeOffsetX(START)
        .failOffsetX(-NOT)
        .failOffsetY([-NOT, NOT])
        .onUpdate((e) => {
          const pulled = Math.max(0, e.translationX - START);
          // Past where it stops, it still gives a little.
          moved.set(pulled < FULL ? pulled : FULL + (pulled - FULL) * 0.12);
          const enough = pulled >= ENOUGH;
          if (enough !== armed.get()) {
            armed.set(enough);
            if (enough) scheduleOnRN(tick);
          }
        })
        .onEnd(() => {
          if (armed.get()) scheduleOnRN(onReply);
        })
        .onFinalize(() => {
          armed.set(false);
          moved.set(withTiming(0, BACK));
        }),
    [armed, disabled, moved, onReply],
  );
  const around = useMemo(() => [...outer, pan], [outer, pan]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: moved.get() }] }));
  const button = useAnimatedStyle(() => {
    const shown = interpolate(moved.get(), [16, ENOUGH], [0, 1], "clamp");
    return { opacity: shown, transform: [{ scale: 0.6 + 0.4 * shown }] };
  });
  return (
    <View className="max-w-full min-w-0">
      <View pointerEvents="none" className="absolute inset-y-0 left-1 justify-center">
        <Animated.View
          className="size-9 items-center justify-center rounded-full bg-primary"
          style={button}
        >
          <Icon icon={Reply} size={18} color={colors.primaryFg} strokeWidth={2} />
        </Animated.View>
      </View>
      <Around value={around}>
        <GestureDetector gesture={pan}>
          <Animated.View className="max-w-full min-w-0" style={style}>
            {children}
          </Animated.View>
        </GestureDetector>
      </Around>
    </View>
  );
}

/**
 * What's too wide for a bubble scrolls sideways in it. A ScrollView grows to fill its parent, and
 * a bubble is as tall as what's in it: on iOS the two made a bubble thousands of points tall.
 */
export function Sideways({ children, ...props }: ScrollViewProps) {
  const swipes = useContext(Around);
  const [width, setWidth] = useState(0);
  const [content, setContent] = useState(0);
  const scrolls = content > width + 1;
  const native = useMemo(
    () =>
      Gesture.Native()
        .enabled(scrolls)
        .blocksExternalGesture(...swipes),
    [scrolls, swipes],
  );
  return (
    <GestureDetector gesture={native}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="grow-0"
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        onContentSizeChange={setContent}
        {...props}
      >
        {children}
      </ScrollView>
    </GestureDetector>
  );
}
