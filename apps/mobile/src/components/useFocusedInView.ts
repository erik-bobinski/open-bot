import { useEffect, useRef, type ComponentRef, type RefObject } from "react";
import { Keyboard, TextInput, type ScrollView, type ScrollViewProps } from "react-native";

/**
 * For a form with something pinned under it, over the keyboard: scrolls the field being typed in out
 * from behind both. (automaticallyAdjustKeyboardInsets only knows about the keyboard.) Spread what it
 * gives on the ScrollView.
 */
export function useFocusedInView(
  scroll: RefObject<ComponentRef<typeof ScrollView> | null>,
): Pick<ScrollViewProps, "onScroll" | "scrollEventThrottle"> {
  const offset = useRef(0);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => {
      const view = scroll.current?.getNativeScrollRef();
      const field = TextInput.State.currentlyFocusedInput();
      if (!view || !field) return;
      view.measureInWindow((_x, top, _w, height) =>
        field.measureInWindow((_fx, y, _fw, tall) => {
          const hidden = y + tall + 16 - (top + height);
          if (hidden > 0) scroll.current?.scrollTo({ y: offset.current + hidden, animated: true });
        }),
      );
    });
    return () => shown.remove();
  }, [scroll]);
  return {
    scrollEventThrottle: 16,
    onScroll: (e) => {
      offset.current = e.nativeEvent.contentOffset.y;
    },
  };
}
