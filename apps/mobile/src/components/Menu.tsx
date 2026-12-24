import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import { BackHandler, Keyboard, Pressable, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { useColors } from "../theme.ts";
import { MenuCard, menuHeight, useMenuWidth } from "./MenuCard.tsx";
import { menuPlace, type Box } from "./menuPlace.ts";
import type { MenuItem } from "./ui.tsx";

type Anchor = ComponentRef<typeof View>;

interface Opened {
  readonly from: Box;
  readonly items: ReadonlyArray<MenuItem>;
  readonly row: number;
  readonly width: number;
  readonly lifted: ReactNode;
  readonly onClose: () => void;
}

interface Layer {
  readonly view: RefObject<Anchor | null>;
  readonly open: (menu: Opened | null) => void;
}
const LayerContext = createContext<Layer | null>(null);

/**
 * What menus are drawn over: the app, and each sheet that has any. They have to be measured and drawn
 * in the same place, since iOS doesn't say where on the screen a sheet is.
 */
export function MenuLayer({ children }: { children: ReactNode }) {
  const view = useRef<Anchor>(null);
  const [opened, open] = useState<Opened | null>(null);
  const [layer] = useState<Layer>(() => ({ view, open }));
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <LayerContext value={layer}>
      <View
        ref={view}
        className="flex-1"
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setSize({ width, height });
        }}
      >
        {children}
        {opened ? <OpenMenu {...opened} screen={size} /> : null}
      </View>
    </LayerContext>
  );
}

/** A short list of actions, right where it was asked for: at the button, or the row being held. */
export function Menu({
  visible,
  onClose,
  items,
  anchor,
  row = 44,
  width = 250,
  lifted,
}: {
  visible: boolean;
  onClose: () => void;
  items: ReadonlyArray<MenuItem>;
  /** What it opens from. */
  anchor: RefObject<Anchor | null>;
  row?: number;
  width?: number;
  /** What's held, again: drawn in its place, over everything else in the shade. */
  lifted?: ReactNode;
}) {
  const layer = use(LayerContext);
  const latest = useRef({ items, lifted, onClose });
  useLayoutEffect(() => {
    latest.current = { items, lifted, onClose };
  });
  useEffect(() => {
    const over = layer?.view.current;
    if (!visible || !layer || !over) return;
    anchor.current?.measureLayout(over, (x, y, w, height) =>
      layer.open({ from: { x, y, width: w, height }, row, width, ...latest.current }),
    );
    return () => layer.open(null);
  }, [anchor, layer, row, visible, width]);
  return null;
}

function OpenMenu({
  from,
  items,
  row,
  width,
  lifted,
  onClose,
  screen,
}: Opened & { screen: { width: number; height: number } }) {
  const colors = useColors();
  const safe = useSafeAreaInsets();
  // Over the keyboard, where the composer's is.
  const keyboard = Keyboard.metrics?.()?.height ?? 0;
  const insets = { top: safe.top, bottom: Math.max(safe.bottom, keyboard) };
  const wide = useMenuWidth(width);
  const at = menuPlace({
    screen,
    insets,
    from,
    menu: { width: wide, height: menuHeight(items, row) },
  });
  const open = useSharedValue(0);
  useEffect(() => {
    open.set(withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) }));
  }, [open]);
  const close = (then?: () => void) => {
    const gone = () => {
      onClose();
      then?.();
    };
    open.set(
      withTiming(0, { duration: 120, easing: Easing.out(Easing.quad) }, () => {
        scheduleOnRN(gone);
      }),
    );
  };
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current();
      return true;
    });
    return () => back.remove();
  }, []);
  // The phone was turned: what it opened from isn't there any more.
  const window = useWindowDimensions().width;
  const first = useRef(window);
  useEffect(() => {
    if (window !== first.current) onClose();
  }, [onClose, window]);

  const shade = useAnimatedStyle(() => ({ opacity: open.get() * 0.75 }));
  const appear = useAnimatedStyle(() => ({
    opacity: open.get(),
    transform: [{ scale: 0.9 + 0.1 * open.get() }],
  }));
  return (
    <View
      className="absolute inset-0"
      accessibilityViewIsModal
      onAccessibilityEscape={() => close()}
    >
      {lifted ? (
        <Animated.View
          className="absolute inset-0"
          style={[{ backgroundColor: colors.shade }, shade]}
        />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close"
        className="absolute inset-0"
        onPress={() => close()}
      />
      {lifted ? (
        <View
          pointerEvents="none"
          className="absolute"
          style={{ left: from.x, top: from.y, width: from.width, height: from.height }}
        >
          {lifted}
        </View>
      ) : null}
      <MenuCard
        items={items}
        row={row}
        onPick={(item) => close(item.onPress)}
        style={[
          { left: at.x, top: at.y, width: wide, height: at.height, transformOrigin: at.corner },
          appear,
        ]}
      />
    </View>
  );
}
