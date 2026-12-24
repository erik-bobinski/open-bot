import { Check, ChevronDown, X, type LucideIcon } from "lucide-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text as RNText,
  TextInput as RNTextInput,
  useWindowDimensions,
  View,
  type ModalProps,
  type PressableProps,
  type TextInputProps,
  type TextProps,
} from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { useColors } from "../theme.ts";

/**
 * Mobile counterparts of apps/web/src/components/ui.tsx: same tokens, same variants, sized for
 * touch (44pt targets). Ink on soft fills, colour only from avatars and status.
 */
export const cx = (...classes: Array<string | false | null | undefined>): string =>
  classes.filter(Boolean).join(" ");

const SIZE = /(?:^|\s)text-\[\d/;
const COLOR = /(?:^|\s)text-(?!\[\d|center|left|right|justify)[a-z[#]/;

/**
 * How far the app's own text grows with the phone's text size (iOS goes to 3.6×, Android to 2×).
 * Buttons, tabs and rows hold it up to here; past it words were cut off or down to "A…". What's
 * said in a chat (SelectableText) grows all the way.
 */
export const TEXT_GROWS = 1.6;
/** The same for a bar's title and buttons, which share one line. */
export const BAR_TEXT_GROWS = 1.3;

/**
 * The 15px / ink defaults only apply when the caller didn't set a size or colour: class conflicts
 * resolve by stylesheet order, not className order, so a default `text-ink` beat e.g.
 * `text-[#141414]` (white text on the white Review / primary buttons in dark mode).
 */
export function Text({ className = "", ...props }: TextProps & { className?: string }) {
  return (
    <RNText
      maxFontSizeMultiplier={TEXT_GROWS}
      className={cx(
        !SIZE.test(className) && "text-[15px]",
        !COLOR.test(className) && "text-ink",
        className,
      )}
      {...props}
    />
  );
}

/** One icon look throughout: 1.5 stroke, ink-60 unless told otherwise. */
export function Icon({
  icon: I,
  size = 20,
  color,
  strokeWidth = 1.6,
}: {
  icon: LucideIcon;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const colors = useColors();
  return <I size={size} color={color ?? colors.ink60} strokeWidth={strokeWidth} />;
}

type Variant = "primary" | "accent" | "secondary" | "tonal" | "ghost" | "danger" | "destructive";
type Size = "sm" | "md" | "lg";

// Literal `active:` classes (pressed): Tailwind only generates classes it can see in the source.
const variants: Record<Variant, { box: string; text: string }> = {
  primary: { box: "bg-primary active:bg-primary-hover", text: "text-primary-fg" },
  /** Blue call to action (Enable, Connect). */
  accent: { box: "bg-accent active:opacity-85", text: "text-white" },
  secondary: { box: "bg-field active:bg-pressed", text: "text-ink" },
  tonal: { box: "bg-field active:bg-pressed", text: "text-ink" },
  ghost: { box: "bg-transparent active:bg-pressed", text: "text-ink" },
  danger: { box: "bg-red-soft active:opacity-80", text: "text-red" },
  /** Solid red for a destructive action's own button (Delete bot); white text stays readable. */
  // A fixed deep red: the dark theme's red is a light pink that white text can't be read on.
  destructive: { box: "bg-[#d72d38] active:opacity-80", text: "text-white" },
};
const sizes: Record<Size, { box: string; text: string }> = {
  sm: { box: "h-8 px-3.5 gap-1.5 rounded-full", text: "text-[15px]" },
  md: { box: "h-10 px-4 gap-2 rounded-full", text: "text-[15px]" },
  lg: { box: "h-12 px-5 gap-2 rounded-full", text: "text-[16px]" },
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  textClassName,
  loading,
  disabled,
  icon,
  children,
  ...rest
}: Omit<PressableProps, "children"> & {
  variant?: Variant;
  size?: Size;
  className?: string;
  textClassName?: string;
  loading?: boolean;
  icon?: LucideIcon;
  children?: ReactNode;
}) {
  const colors = useColors();
  const v = variants[variant];
  const s = sizes[size];
  const off = disabled === true || loading === true;
  const fg =
    variant === "primary"
      ? colors.primaryFg
      : variant === "danger"
        ? colors.red
        : variant === "accent" || variant === "destructive"
          ? "#ffffff"
          : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={off}
      {...rest}
      className={cx(
        "flex-row items-center justify-center",
        s.box,
        v.box,
        off && "opacity-40",
        className,
      )}
    >
      {loading ? <ActivityIndicator size="small" color={fg} /> : null}
      {!loading && icon ? <Icon icon={icon} size={size === "sm" ? 16 : 18} color={fg} /> : null}
      {typeof children === "string" ? (
        <Text className={cx(s.text, v.text, textClassName)} numberOfLines={1}>
          {children}
        </Text>
      ) : (
        children
      )}
    </Pressable>
  );
}

export function IconButton({
  label,
  icon,
  onPress,
  disabled,
  active,
  round,
  size = 20,
  color,
  className,
  ...rest
}: Omit<PressableProps, "children"> & {
  label: string;
  icon: LucideIcon;
  active?: boolean;
  /** Filled round header button: elevated, a hairline ring, a bright glyph. */
  round?: boolean;
  size?: number;
  color?: string;
  className?: string;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={onPress}
      disabled={disabled}
      {...rest}
      className={cx(
        "items-center justify-center rounded-full",
        round
          ? "size-11 border border-line bg-elevated active:bg-elevated-hover"
          : "size-10 active:bg-pressed",
        active && "bg-pressed",
        disabled && "opacity-35",
        className,
      )}
    >
      <Icon
        icon={icon}
        size={size}
        color={color ?? (active ? colors.ink : round ? colors.icon : colors.ink60)}
      />
    </Pressable>
  );
}

export function Spinner({ size = "small", color }: { size?: "small" | "large"; color?: string }) {
  const colors = useColors();
  return <ActivityIndicator size={size} color={color ?? colors.ink60} />;
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const colors = useColors();
  return (
    <Switch
      accessibilityLabel={label}
      value={checked}
      onValueChange={onChange}
      disabled={disabled}
      trackColor={{ true: colors.accent, false: colors.ink15 }}
      thumbColor="#ffffff"
      ios_backgroundColor={colors.ink15}
    />
  );
}

/** Pill with a 6px dot: Running (lavender), Done (green), Failed (red), Waiting (blue). */
export function StatusPill({
  tone,
  children,
}: {
  tone: "running" | "done" | "failed" | "waiting";
  children: ReactNode;
}) {
  const colors = useColors();
  const tones = {
    running: { box: "bg-running-bg", text: "text-running-fg", dot: colors.runningFg },
    done: { box: "bg-green-soft", text: "text-green", dot: colors.green },
    failed: { box: "bg-red-soft", text: "text-red", dot: colors.red },
    waiting: { box: "bg-blue-soft", text: "text-blue", dot: colors.blue },
  } as const;
  const t = tones[tone];
  return (
    <View
      className={cx("h-[22px] flex-row items-center gap-1.5 self-start rounded-full px-2", t.box)}
    >
      {tone === "running" ? (
        <ActivityIndicator size={10} color={t.dot} />
      ) : (
        <View className="size-1.5 rounded-full" style={{ backgroundColor: t.dot }} />
      )}
      <Text className={cx("text-[13px] font-medium", t.text)}>{children}</Text>
    </View>
  );
}

// ── form controls ────────────────────────────────────────────────────────────
/** Text field: card-filled with a hairline ring. */
export const inputClass =
  "min-h-11 w-full rounded-xl bg-card px-3.5 py-2.5 text-[16px] text-ink border border-line-strong";

export function TextField({
  className,
  ref,
  ...props
}: TextInputProps & {
  className?: string;
  ref?: React.Ref<React.ComponentRef<typeof RNTextInput>>;
}) {
  const colors = useColors();
  return (
    <RNTextInput
      ref={ref}
      maxFontSizeMultiplier={TEXT_GROWS}
      placeholderTextColor={colors.ink40}
      selectionColor={colors.focus}
      className={cx(inputClass, className)}
      {...props}
    />
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="gap-1.5">
      <Text className="pl-3.5 text-[14px] text-ink-60">{label}</Text>
      {children}
      {hint ? (
        typeof hint === "string" ? (
          <Text className="pl-3.5 text-[13px] leading-[18px] text-ink-40">{hint}</Text>
        ) : (
          hint
        )
      ) : null}
    </View>
  );
}

/** Grouped card: a fine ring, rows inset 14px and separated by hairlines. */
export function RowCard({ children, className }: { children: ReactNode; className?: string }) {
  const items = (Array.isArray(children) ? children : [children]).filter(Boolean);
  return (
    <View
      className={cx("overflow-hidden rounded-2xl border border-line-strong bg-card", className)}
    >
      {items.map((child, i) => (
        <View key={i} className={i > 0 ? "border-t border-line" : ""}>
          {child}
        </View>
      ))}
    </View>
  );
}

export function Row({
  title,
  description,
  children,
  onPress,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  onPress?: () => void;
}) {
  const body = (
    <>
      <View className="min-w-0 flex-1">
        {typeof title === "string" ? <Text className="text-[15px] leading-5">{title}</Text> : title}
        {description ? (
          typeof description === "string" ? (
            <Text className="mt-0.5 text-[14px] leading-[20px] text-ink-60">{description}</Text>
          ) : (
            description
          )
        ) : null}
      </View>
      {children ? <View className="shrink-0 flex-row items-center gap-2">{children}</View> : null}
    </>
  );
  const box = "min-h-14 flex-row items-center gap-4 px-3.5 py-3";
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className={cx(box, "active:bg-pressed")}
    >
      {body}
    </Pressable>
  ) : (
    <View className={box}>{body}</View>
  );
}

/** A settings group's name, lined up with the text of the rows below it. */
export const GroupLabel = ({ children, first }: { children: ReactNode; first?: boolean }) => (
  <Text className={cx("mb-2 pr-1 pl-3.5 text-[14px] text-ink-60", first ? "mt-0" : "mt-6")}>
    {children}
  </Text>
);

/** Pill tabs: the current one sits on a filled pill. */
export function Tabs<T extends string>({
  value,
  onChange,
  options,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<readonly [T, string]>;
  className?: string;
}) {
  return (
    <View accessibilityRole="tablist" className={cx("flex-row items-center gap-1", className)}>
      {options.map(([id, label]) => (
        <Pressable
          key={id}
          accessibilityRole="tab"
          accessibilityState={{ selected: value === id }}
          onPress={() => onChange(id)}
          className={cx("h-8 justify-center rounded-full px-3.5", value === id && "bg-field")}
        >
          <Text className={cx("text-[15px]", value === id ? "text-ink" : "text-ink-60")}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** A group's label with an optional action on the right (web's SectionLabel). */
export function SectionLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <View className="mb-2.5 min-h-6 flex-row items-center justify-between pr-1 pl-3.5">
      <Text className="text-[14px] text-ink-60">{children}</Text>
      {action}
    </View>
  );
}

/** Grouped card: rounded, a fine ring. */
export const CARD = "overflow-hidden rounded-2xl border border-line-strong bg-card";

/** The details pane's cards: 12px corners, a 1px line. */
export const PANE_CARD = "overflow-hidden rounded-xl border border-line bg-card";

// ── sheets & menus ───────────────────────────────────────────────────────────
/**
 * For every Modal. iOS shows one in portrait only unless told otherwise, and turned the whole app
 * back to portrait with it.
 */
export const ANY_WAY_UP: ModalProps["supportedOrientations"] = [
  "portrait",
  "portrait-upside-down",
  "landscape-left",
  "landscape-right",
];

/**
 * Runs `fn` once the keyboard is down (right away if it isn't up). For opening a Modal from a
 * screen with a focused input: blurring in the same tick races the presentation, and iOS then
 * refocuses that input (keyboard and all) when the Modal closes.
 */
export function afterKeyboardHides(fn: () => void): void {
  if (!Keyboard.isVisible()) {
    fn();
    return;
  }
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    sub.remove();
    clearTimeout(timer);
    fn();
  };
  const sub = Keyboard.addListener("keyboardDidHide", run);
  const timer = setTimeout(run, 500); // in case the hide event never comes
  Keyboard.dismiss();
}

/**
 * Bottom sheet over a dimmed backdrop (web's Dialog on narrow screens: rounded top, slides up).
 * Tap the backdrop or the ✕, or drag it down by its handle (menus: from anywhere), to close.
 * The slide, the backdrop and the drag all run on the UI thread, so it stays smooth while the
 * JS thread is busy re-rendering whatever opened it.
 */
export function Sheet({
  visible,
  onClose,
  title,
  children,
  scroll = true,
  dragAnywhere = false,
  onDismissed,
}: {
  visible: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  scroll?: boolean;
  /** Drag to dismiss from the whole sheet, not just the handle (for content that doesn't scroll). */
  dragAnywhere?: boolean;
  /**
   * Once it's fully gone, native modal included. Anything that presents something else (another
   * sheet, a screen) must wait for this: iOS won't present while this modal is still up, and the
   * new one is then left as an invisible layer that swallows every touch.
   */
  onDismissed?: () => void;
}) {
  const insets = useSafeAreaInsets();
  // Stays mounted after `visible` turns false until the slide-out has finished.
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  const wasMounted = useRef(mounted);
  useEffect(() => {
    // Android has no onDismiss; the modal is gone once it's unmounted.
    if (wasMounted.current && !mounted && Platform.OS !== "ios") onDismissed?.();
    wasMounted.current = mounted;
  }, [mounted, onDismissed]);
  const progress = useSharedValue(0); // 0 = off screen, 1 = up
  const drag = useSharedValue(0); // how far it's been pulled down
  const height = useSharedValue(800);

  useEffect(() => {
    if (visible) {
      drag.set(0);
      progress.set(withTiming(1, { duration: 280, easing: Easing.out(Easing.cubic) }));
    } else {
      progress.set(
        withTiming(0, { duration: 200, easing: Easing.in(Easing.quad) }, (finished) => {
          if (finished) scheduleOnRN(setMounted, false);
        }),
      );
    }
  }, [visible, progress, drag]);

  const pan = Gesture.Pan()
    .activeOffsetY(8)
    .failOffsetX([-24, 24])
    .onUpdate((e) => {
      // Follows the finger down; resists going up.
      drag.set(e.translationY > 0 ? e.translationY : e.translationY / 5);
    })
    .onEnd((e) => {
      const h = height.get();
      if (drag.get() > Math.min(140, h * 0.3) || e.velocityY > 900) {
        drag.set(
          withTiming(h, { duration: 180, easing: Easing.out(Easing.quad) }, () => {
            scheduleOnRN(onClose);
          }),
        );
      } else {
        drag.set(withTiming(0, { duration: 200, easing: Easing.out(Easing.cubic) }));
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.get()) * height.get() + Math.max(drag.get(), -24) }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.get() * (1 - Math.min(1, Math.max(0, drag.get()) / height.get())),
  }));

  const handle = (
    <View>
      <View className="items-center pt-2 pb-1">
        <View className="h-1 w-9 rounded-full bg-ink-15" />
      </View>
      {title !== undefined ? (
        <View className="h-12 flex-row items-center gap-2 pr-2.5 pl-5">
          {typeof title === "string" ? (
            <Text className="flex-1 text-[17px] font-medium" numberOfLines={1}>
              {title}
            </Text>
          ) : (
            <View className="flex-1">{title}</View>
          )}
          <IconButton label="Close" icon={X} onPress={onClose} />
        </View>
      ) : null}
    </View>
  );
  const sheet = (
    <Animated.View
      onLayout={(e) => height.set(e.nativeEvent.layout.height)}
      className="max-h-[88%] overflow-hidden rounded-t-3xl bg-panel"
      style={[{ paddingBottom: Math.max(insets.bottom, 16) }, sheetStyle]}
    >
      {dragAnywhere ? handle : <GestureDetector gesture={pan}>{handle}</GestureDetector>}
      {scroll ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="px-5 pb-2"
          automaticallyAdjustKeyboardInsets
        >
          {children}
        </ScrollView>
      ) : (
        children
      )}
    </Animated.View>
  );

  return (
    <Modal
      visible={mounted}
      transparent
      supportedOrientations={ANY_WAY_UP}
      animationType="none"
      onRequestClose={onClose}
      onDismiss={Platform.OS === "ios" ? onDismissed : undefined}
    >
      {/* A Modal is its own native root, so gestures inside it need their own root view. */}
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View className="flex-1 justify-end">
          <Animated.View className="absolute inset-0 bg-overlay" style={backdropStyle}>
            <Pressable accessibilityLabel="Close" className="flex-1" onPress={onClose} />
          </Animated.View>
          {dragAnywhere ? <GestureDetector gesture={pan}>{sheet}</GestureDetector> : sheet}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** Web's ConfirmDialog (title, body, Cancel and the action) as a bottom sheet. */
export function ConfirmSheet({
  visible,
  title,
  children,
  confirmLabel,
  tone = "danger",
  loading,
  error,
  onCancel,
  onConfirm,
  onDismissed,
}: {
  visible: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  /** `danger`: a red action (delete, remove, reset). */
  tone?: "danger" | "default";
  loading?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  /** Once the sheet is fully gone (see Sheet). */
  onDismissed?: () => void;
}) {
  return (
    <Sheet
      visible={visible}
      onClose={onCancel}
      // Names can be long, and the question is the point: up to two lines.
      title={
        <Text className="text-[17px] leading-[22px] font-medium" numberOfLines={2}>
          {title}
        </Text>
      }
      scroll={false}
      {...(onDismissed ? { onDismissed } : {})}
    >
      <View className="gap-4 px-5 pt-1 pb-2">
        {typeof children === "string" ? (
          <Text className="text-[15px] leading-[21px] text-ink-60">{children}</Text>
        ) : (
          children
        )}
        {error ? (
          <Text accessibilityRole="alert" className="text-[15px] text-red">
            {error}
          </Text>
        ) : null}
        <View className="flex-row gap-2">
          <Button variant="secondary" size="lg" className="flex-1" onPress={onCancel}>
            Cancel
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : "primary"}
            size="lg"
            className="flex-1"
            loading={loading === true}
            onPress={onConfirm}
          >
            {confirmLabel}
          </Button>
        </View>
      </View>
    </Sheet>
  );
}

export interface MenuItem {
  readonly key: string;
  readonly label: string;
  readonly icon?: LucideIcon;
  readonly onPress: () => void;
  readonly destructive?: boolean;
  readonly checked?: boolean;
  readonly disabled?: boolean;
  /** Draws a divider above this item (web menu's separators). */
  readonly divider?: boolean;
}

/** Action menu as a bottom sheet (web's dropdown Menu, touch-sized). */
export function MenuSheet({
  visible,
  onClose,
  title,
  header,
  items,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  header?: ReactNode;
  items: ReadonlyArray<MenuItem>;
}) {
  const colors = useColors();
  // A phone on its side is too low for a long menu: it scrolls there.
  const low = useWindowDimensions().height < 500;
  // The picked action runs once the sheet is gone (see Sheet's onDismissed).
  const pending = useRef<(() => void) | null>(null);
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={title}
      scroll={low}
      dragAnywhere={!low}
      onDismissed={() => {
        const action = pending.current;
        pending.current = null;
        action?.();
      }}
    >
      <View className="px-3 pb-1">
        {header}
        {items.map((item) => (
          <View key={item.key}>
            {item.divider ? <View className="mx-3 my-1.5 h-px bg-line-strong" /> : null}
            <Pressable
              // iOS has no menu-item trait (VoiceOver read the rows as plain text).
              accessibilityRole={Platform.OS === "web" ? "menuitem" : "button"}
              disabled={item.disabled}
              onPress={() => {
                pending.current = item.onPress;
                onClose();
              }}
              className={cx(
                "h-12 flex-row items-center gap-3 rounded-xl px-3 active:bg-pressed",
                item.disabled && "opacity-40",
              )}
            >
              {item.icon ? (
                <Icon icon={item.icon} color={item.destructive ? colors.red : colors.ink60} />
              ) : null}
              <Text className={cx("flex-1 text-[16px]", item.destructive && "text-red")}>
                {item.label}
              </Text>
              {item.checked ? <Icon icon={Check} size={18} color={colors.ink} /> : null}
            </Pressable>
          </View>
        ))}
      </View>
    </Sheet>
  );
}

/** Web's <Select>: a filled chip with a chevron that opens a picker sheet. */
export function Select<T extends string>({
  value,
  options,
  onChange,
  title,
  chip,
  disabled,
  className,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string; detail?: string }>;
  onChange: (value: T) => void;
  title: string;
  chip?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        disabled={disabled}
        onPress={() => setOpen(true)}
        className={cx(
          "flex-row items-center gap-2 rounded-xl pr-2.5 active:bg-pressed",
          chip
            ? "h-9 border border-line-strong pl-3"
            : "min-h-11 border border-line-strong bg-card pl-3.5",
          disabled && "opacity-40",
          className,
        )}
      >
        <Text className={cx("flex-1", chip ? "text-[15px]" : "text-[16px]")} numberOfLines={1}>
          {current?.label ?? value}
        </Text>
        <ChevronDown size={16} color={colors.ink40} strokeWidth={1.8} />
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title={title} scroll={false}>
        <ScrollView className="max-h-[480px]" contentContainerClassName="px-3 pb-1">
          {options.map((o) => (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ selected: o.value === value }}
              onPress={() => {
                setOpen(false);
                onChange(o.value);
              }}
              className="min-h-12 flex-row items-center gap-3 rounded-xl px-3 py-2.5 active:bg-pressed"
            >
              <View className="flex-1">
                <Text className="text-[16px]">{o.label}</Text>
                {o.detail ? (
                  <Text className="mt-0.5 text-[14px] leading-[20px] text-ink-60">{o.detail}</Text>
                ) : null}
              </View>
              {o.value === value ? <Icon icon={Check} size={18} color={colors.ink} /> : null}
            </Pressable>
          ))}
        </ScrollView>
      </Sheet>
    </>
  );
}
