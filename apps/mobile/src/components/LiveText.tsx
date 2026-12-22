import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { Text } from "../features/chat/Text.tsx";
import { useColors } from "../theme.ts";

/**
 * What a bot is up to, with a light passing over the words (web's LiveText and .shimmer). Whoever
 * shows it gives screen readers the plain words: these are often a joke, and change now and then.
 */
export function LiveText({
  text,
  plain,
  delayed = false,
  still = false,
}: {
  text: string;
  /** What it's about: the next line for the same work comes without the wait. */
  plain: string;
  /** Wait a second before showing, so what's over in a blink never flickers by. */
  delayed?: boolean;
  /** Nothing is moving: the bot waits for you. */
  still?: boolean;
}) {
  return (
    <Animated.View
      key={plain}
      className="min-w-0 shrink"
      {...(delayed ? { entering: FadeIn.delay(1000).duration(200) } : {})}
    >
      <Animated.View key={text} entering={FadeIn.duration(140)}>
        <Shimmer text={text} still={still} />
      </Animated.View>
    </Animated.View>
  );
}

/**
 * Text can't be filled with a gradient here, so it's the other way round: bright words under a veil
 * in the pane's own color, which only shows where it dims them, with a clear gap that moves along.
 */
function Shimmer({ text, still }: { text: string; still: boolean }) {
  const { panel } = useColors();
  const moving = !useReducedMotion() && !still;
  const [width, setWidth] = useState(0);
  const sweep = useSharedValue(0);
  useEffect(() => {
    if (!moving) return;
    sweep.set(0);
    sweep.set(withRepeat(withTiming(1, { duration: 2200, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(sweep);
  }, [moving, sweep]);
  const veil = useAnimatedStyle(() => ({
    transform: [{ translateX: (sweep.value - 1) * 2 * width }],
  }));
  const shown = moving && width > 0;
  return (
    <View
      className="self-start overflow-hidden"
      onLayout={(e) => setWidth(Math.ceil(e.nativeEvent.layout.width))}
    >
      <Text
        className={shown ? "text-[16px] leading-6 text-ink" : "text-[16px] leading-6 text-ink-60"}
      >
        {text}
      </Text>
      {shown ? (
        <Animated.View
          pointerEvents="none"
          className="absolute inset-y-0 left-0"
          style={[{ width: width * 3 }, veil]}
        >
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="veil" x1="0" y1="0" x2="1" y2="0">
                <Stop offset={0.35} stopColor={panel} stopOpacity={0.5} />
                <Stop offset={0.5} stopColor={panel} stopOpacity={0} />
                <Stop offset={0.65} stopColor={panel} stopOpacity={0.5} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#veil)" />
          </Svg>
        </Animated.View>
      ) : null}
    </View>
  );
}
