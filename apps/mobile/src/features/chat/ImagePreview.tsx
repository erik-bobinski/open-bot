import { Image } from "expo-image";
import { X } from "lucide-react-native";
import { Modal, Pressable, StatusBar, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { useEffect } from "react";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { ANY_WAY_UP, Icon } from "../../components/ui.tsx";
import { Text } from "./Text.tsx";

/**
 * Full-screen image (web's click-to-enlarge Dialog): pinch to zoom, drag while zoomed,
 * double-tap to zoom in / reset, close button top right. Not zoomed, drag it away (down, like
 * Photos) to close: it follows the finger as the backdrop fades, and springs back if let go early.
 */
const DISMISS_DISTANCE = 120;
const DISMISS_VELOCITY = 800;

export function ImagePreview({
  uri,
  title,
  onClose,
}: {
  uri: string | null;
  title: string;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const scale = useSharedValue(1);
  const saved = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);

  const reset = () => {
    "worklet";
    scale.set(withTiming(1));
    saved.set(1);
    x.set(withTiming(0));
    y.set(withTiming(0));
    savedX.set(0);
    savedY.set(0);
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.set(Math.min(6, Math.max(0.8, saved.get() * e.scale)));
    })
    .onEnd(() => {
      if (scale.get() <= 1) reset();
      else saved.set(scale.get());
    });
  const pan = Gesture.Pan()
    .averageTouches(true)
    .onUpdate((e) => {
      x.set(savedX.get() + e.translationX);
      y.set(savedY.get() + e.translationY);
    })
    .onEnd((e) => {
      if (saved.get() > 1 || scale.get() > 1) {
        savedX.set(x.get());
        savedY.set(y.get());
        return;
      }
      // Not zoomed: this was a drag to close.
      if (Math.abs(e.translationY) > DISMISS_DISTANCE || Math.abs(e.velocityY) > DISMISS_VELOCITY) {
        scheduleOnRN(onClose);
        return;
      }
      x.set(withSpring(0, { damping: 20, stiffness: 240 }));
      y.set(withSpring(0, { damping: 20, stiffness: 240 }));
    });
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (saved.get() > 1) reset();
      else {
        scale.set(withTiming(2.5));
        saved.set(2.5);
      }
    });
  const gesture = Gesture.Simultaneous(pinch, pan, doubleTap);

  const style = useAnimatedStyle(() => {
    // Dragging to close shrinks the image a little as it goes.
    const pulling = saved.get() <= 1 ? Math.min(Math.abs(y.get()) / 1000, 0.15) : 0;
    return {
      transform: [
        { translateX: x.get() },
        { translateY: y.get() },
        { scale: scale.get() * (1 - pulling) },
      ],
    };
  });
  const backdrop = useAnimatedStyle(() => ({
    opacity: saved.get() <= 1 ? 1 - Math.min(Math.abs(y.get()) / 400, 0.75) : 1,
  }));

  // Start every opening centred and unzoomed. (Not on close: the image would jump back to the
  // middle while the modal fades out after a drag.)
  useEffect(() => {
    if (uri === null) return;
    scale.set(1);
    saved.set(1);
    x.set(0);
    y.set(0);
    savedX.set(0);
    savedY.set(0);
  }, [uri, scale, saved, x, y, savedX, savedY]);

  const close = onClose;

  return (
    <Modal
      visible={uri !== null}
      transparent
      supportedOrientations={ANY_WAY_UP}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={close}
    >
      <StatusBar barStyle="light-content" />
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View className="flex-1">
          <Animated.View className="absolute inset-0 bg-black" style={backdrop} />
          <GestureDetector gesture={gesture}>
            <Animated.View className="flex-1" style={style}>
              {uri ? (
                <Image
                  source={{ uri }}
                  contentFit="contain"
                  accessibilityLabel={title}
                  style={{ flex: 1 }}
                />
              ) : null}
            </Animated.View>
          </GestureDetector>
          <View
            pointerEvents="box-none"
            className="absolute inset-x-0 top-0 flex-row items-center gap-2 pr-2 pl-4"
            style={{ paddingTop: insets.top + 4 }}
          >
            <Text className="min-w-0 flex-1 text-[15px] font-medium text-white" numberOfLines={1}>
              {title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={8}
              onPress={close}
              className="size-10 items-center justify-center rounded-full bg-white/15 active:bg-white/25"
            >
              <Icon icon={X} size={20} color="#fff" />
            </Pressable>
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
