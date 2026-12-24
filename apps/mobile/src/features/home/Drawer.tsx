import { useEffect, useMemo, type ReactNode } from "react";
import { BackHandler, Keyboard, Pressable, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { setDrawer, useShown } from "../../navigation.ts";
import { useColors } from "../../theme.ts";
import { SwipesAround } from "../chat/swipes.tsx";
import { drawerWidth, restOfTheWay, settles } from "./drawer.ts";

const closeKeyboard = () => Keyboard.dismiss();
/** A sideways start, the same as the chat's other swipes need (swipes.tsx). */
const START = 12;
const NOT = 10;
/** The chat's corners once it's out of the way: about a phone's own. */
const CORNER = 44;

/** The chat list, and over it the chat, which moves aside for it. */
export function Drawer({ list, children }: { list: ReactNode; children: ReactNode }) {
  const colors = useColors();
  const open = useShown((s) => s.drawer);
  const screen = useWindowDimensions().width;
  // Sideways, the camera is on one side.
  const { left } = useSafeAreaInsets();
  const width = drawerWidth(screen) + left;
  /** How far the chat has moved, and where it's going. */
  const x = useSharedValue(open ? width : 0);
  const goal = useSharedValue(open ? width : 0);
  const from = useSharedValue(0);

  useEffect(() => {
    const to = open ? width : 0;
    // The chat's, or the search's.
    closeKeyboard();
    // A swipe has already sent it there.
    if (goal.get() === to) return;
    goal.set(to);
    x.set(
      withTiming(to, {
        duration: restOfTheWay(x.get(), to, width),
        easing: Easing.out(Easing.cubic),
      }),
    );
  }, [goal, open, width, x]);

  useEffect(() => {
    if (!open) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setDrawer(false);
      return true;
    });
    return () => back.remove();
  }, [open]);

  const pan = useMemo(
    () =>
      // One chain from Gesture.Pan(): only then do its callbacks run on the UI thread.
      Gesture.Pan()
        // Each way only: closed, a swipe to the left is the chat's own.
        .activeOffsetX(open ? -START : START)
        .failOffsetX(open ? NOT : -NOT)
        .failOffsetY([-NOT, NOT])
        .onStart(() => {
          from.set(x.get());
          scheduleOnRN(closeKeyboard);
        })
        .onUpdate((e) => {
          const moved = e.translationX - (open ? -START : START);
          x.set(Math.max(0, Math.min(width, from.get() + moved)));
        })
        .onFinalize((e, done) => {
          if (!done && x.get() === goal.get()) return;
          const opens = done
            ? settles({ x: x.get(), width, velocity: e.velocityX })
            : goal.get() > 0;
          const to = opens ? width : 0;
          goal.set(to);
          x.set(
            withTiming(to, {
              duration: restOfTheWay(x.get(), to, width),
              easing: Easing.out(Easing.cubic),
            }),
          );
          if (opens !== open) scheduleOnRN(setDrawer, opens);
        }),
    [from, goal, open, width, x],
  );
  const around = useMemo(() => [pan], [pan]);

  const behind = useAnimatedStyle(() => ({
    transform: [{ translateX: (x.get() / width - 1) * width * 0.25 }],
  }));
  const chat = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }],
    borderRadius: Math.min(1, (x.get() / width) * 4) * CORNER,
  }));
  const shade = useAnimatedStyle(() => ({ opacity: (x.get() / width) * 0.5 }));

  return (
    <SwipesAround value={around}>
      <GestureDetector gesture={pan}>
        <View className="flex-1 overflow-hidden bg-sidebar">
          <Animated.View
            accessibilityElementsHidden={!open}
            importantForAccessibility={open ? "auto" : "no-hide-descendants"}
            onAccessibilityEscape={() => setDrawer(false)}
            className="absolute inset-y-0 left-0"
            style={[{ width, paddingLeft: left }, behind]}
          >
            {list}
          </Animated.View>
          <Animated.View className="flex-1 overflow-hidden bg-panel" style={chat}>
            <View
              className="flex-1"
              accessibilityElementsHidden={open}
              importantForAccessibility={open ? "no-hide-descendants" : "auto"}
            >
              {children}
            </View>
            <Animated.View
              pointerEvents="none"
              className="absolute inset-0"
              style={[{ backgroundColor: colors.shade }, shade]}
            />
            {open ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Back to the chat"
                onPress={() => setDrawer(false)}
                className="absolute inset-0"
              />
            ) : null}
          </Animated.View>
        </View>
      </GestureDetector>
    </SwipesAround>
  );
}
