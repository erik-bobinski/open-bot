import { REACTIONS } from "@open-bot/contracts";
import { messageParts } from "@open-bot/client/lib/parts";
import { react } from "@open-bot/client/state/actions";
import { stampTime } from "@open-bot/client/lib/time";
import { useActivity } from "@open-bot/client/state/activity";
import { markUnread } from "@open-bot/client/state/attention";
import { addCitation, citeProblem, replyTo } from "@open-bot/client/state/citations";
import { useGroups } from "@open-bot/client/state/groups";
import { useThreadViews } from "@open-bot/client/state/threads";
import { toast } from "@open-bot/client/state/toast";
import * as Clipboard from "expo-clipboard";
import { Copy, MessageSquareDot, Quote, Reply, TextCursor } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  Text as RNText,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { create } from "zustand";

import {
  afterKeyboardHides,
  BAR_TEXT_GROWS,
  Button,
  cx,
  Icon,
  Sheet,
  type MenuItem,
} from "../../components/ui.tsx";
import { openHome } from "../../navigation.ts";
import { useColors } from "../../theme.ts";
import { SelectableMarkdown } from "./Markdown.tsx";
import { menuLayout, type Box } from "./menuLayout.ts";
import { tick } from "./MessageActions.tsx";
import { SwipeToReply } from "./swipes.tsx";
import { SelectableText, Text } from "./Text.tsx";

interface Message {
  readonly threadId: string;
  readonly itemId: string;
  readonly text: string;
  /** On the right. */
  readonly yours: boolean;
  readonly at: number;
  /** A bot's reply: written in Markdown, and it can be reacted to. */
  readonly reply: boolean;
}

interface Held extends Message {
  readonly box: Box;
  /** The bubble again, to lift. */
  readonly bubble: ReactNode;
}

const useMenu = create<{
  readonly held: Held | null;
  readonly sheet: { readonly kind: "quote" | "select"; readonly message: Message } | null;
}>(() => ({ held: null, sheet: null }));

/** What can be done with a message, apart from reacting. */
function actionsFor(message: Message): MenuItem[] {
  const { threadId, itemId, text } = message;
  const open = (kind: "quote" | "select") => () => useMenu.setState({ sheet: { kind, message } });
  return [
    { key: "reply", label: "Reply", icon: Reply, onPress: () => replyTo(threadId, itemId, text) },
    ...(messageParts(text).length > 1
      ? [{ key: "quote", label: "Quote a part", icon: Quote, onPress: open("quote") }]
      : []),
    {
      key: "copy",
      label: "Copy",
      icon: Copy,
      onPress: () => void Clipboard.setStringAsync(text).then(tick, () => {}),
    },
    { key: "select", label: "Select text", icon: TextCursor, onPress: open("select") },
    {
      key: "unread",
      label: "Mark as unread",
      icon: MessageSquareDot,
      divider: true,
      // Back to the list: here, the chat would be read again right away.
      onPress: () => {
        const chat =
          useActivity.getState().threads[threadId] ?? useGroups.getState().groups[threadId];
        openHome();
        if (chat) markUnread(chat);
      },
    },
  ];
}

/** A message's bubble. Holding it, or anything in it given `hold`, opens its menu. */
export function HeldBubble({
  message,
  disabled = false,
  className,
  style,
  children,
}: {
  message: Message;
  /** Still being written. */
  disabled?: boolean;
  className: string;
  style?: StyleProp<ViewStyle>;
  children: (hold: () => void) => ReactNode;
}) {
  const [bubble, setBubble] = useState<ComponentRef<typeof View> | null>(null);
  const lifted = useMenu((s) => s.held?.itemId === message.itemId);
  const hold = () => {
    if (disabled) return;
    tick();
    // The chat moves down as the keyboard goes.
    afterKeyboardHides(() =>
      bubble?.measureInWindow((x, y, width, height) =>
        useMenu.setState({
          held: {
            ...message,
            box: { x, y, width, height },
            bubble: (
              <View className={className} style={style}>
                {children(() => {})}
              </View>
            ),
          },
        }),
      ),
    );
  };
  const { threadId, itemId, text } = message;
  const reply = useCallback(() => replyTo(threadId, itemId, text), [threadId, itemId, text]);
  const actions = disabled ? [] : actionsFor(message);
  return (
    <SwipeToReply disabled={disabled} onReply={reply}>
      <Pressable
        ref={setBubble}
        accessible={false}
        delayLongPress={350}
        onLongPress={hold}
        className={className}
        style={[style, lifted && { opacity: 0 }]}
      >
        {children(hold)}
        {disabled ? null : (
          // For screen readers, which can't hold: an element of its own, so that links and bot names
          // in the text stay ones too.
          <View
            pointerEvents="none"
            accessible
            accessibilityRole="button"
            accessibilityLabel={`Message actions. Sent ${stampTime(message.at)}`}
            accessibilityActions={actions.map(({ key, label }) => ({ name: key, label }))}
            onAccessibilityAction={(e) =>
              actions.find((a) => a.key === e.nativeEvent.actionName)?.onPress()
            }
            onAccessibilityTap={hold}
            className="absolute right-0 bottom-0 size-6"
          />
        )}
      </Pressable>
    </SwipeToReply>
  );
}

/** The menu of the message being held, over the whole app, and the sheets it opens. */
export function MessageMenu() {
  const held = useMenu((s) => s.held);
  const sheet = useMenu((s) => s.sheet);
  const closeSheet = () => useMenu.setState({ sheet: null });
  return (
    <>
      {held ? <Lifted key={held.itemId} held={held} /> : null}
      <QuoteSheet message={sheet?.kind === "quote" ? sheet.message : null} onClose={closeSheet} />
      <SelectSheet message={sheet?.kind === "select" ? sheet.message : null} onClose={closeSheet} />
    </>
  );
}

const ROW = 44;
const DIVIDER = 17;
const PADDING = 10;
const SLOT = 46;

function Lifted({ held }: { held: Held }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const mine = useThreadViews((s) => s[held.threadId]?.reactions[held.itemId]?.user);
  const items = actionsFor(held);
  const at = menuLayout({
    screen: { width, height },
    insets,
    bubble: held.box,
    bar: held.reply ? { width: REACTIONS.length * SLOT + 16, height: 56 } : null,
    menu: {
      width: 238 * Math.max(1, Math.min(fontScale, BAR_TEXT_GROWS)),
      height: items.length * ROW + items.filter((i) => i.divider).length * DIVIDER + 2 * PADDING,
    },
    yours: held.yours,
  });

  const open = useSharedValue(0);
  useEffect(() => {
    open.set(withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) }));
  }, [open]);
  const close = useCallback(
    (then?: () => void) => {
      const gone = () => {
        useMenu.setState({ held: null });
        then?.();
      };
      open.set(
        withTiming(0, { duration: 150, easing: Easing.out(Easing.quad) }, () => {
          scheduleOnRN(gone);
        }),
      );
    },
    [open],
  );
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => back.remove();
  }, [close]);
  // The phone was turned: the bubble isn't where it was.
  const first = useRef(width);
  useEffect(() => {
    if (width !== first.current) useMenu.setState({ held: null });
  }, [width]);

  const fromX = held.box.x - at.bubble.x;
  const fromY = held.box.y + at.skipped - at.bubble.y;
  const { scale } = at.bubble;
  const shade = useAnimatedStyle(() => ({ opacity: open.get() * 0.75 }));
  const lift = useAnimatedStyle(() => ({
    transform: [
      { translateX: fromX * (1 - open.get()) },
      { translateY: fromY * (1 - open.get()) },
      { scale: 1 + (scale - 1) * open.get() },
    ],
  }));
  const appear = useAnimatedStyle(() => ({
    opacity: open.get(),
    transform: [{ scale: 0.92 + 0.08 * open.get() }],
  }));
  const side = held.yours ? "right" : "left";
  const floating = "absolute border-[0.5px] border-line-strong bg-elevated shadow-lg";

  return (
    <View
      className="absolute inset-0"
      accessibilityViewIsModal
      onAccessibilityEscape={() => close()}
    >
      {/* The theme's own shade, like the top bar's: darker in the dark, lighter in the light. */}
      <Animated.View
        className="absolute inset-0"
        style={[{ backgroundColor: colors.shade }, shade]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close"
        className="absolute inset-0"
        onPress={() => close()}
      />
      <Animated.View
        className="absolute overflow-hidden rounded-[20px]"
        style={[
          {
            left: at.bubble.x,
            top: at.bubble.y,
            width: held.box.width,
            height: at.bubble.height,
            transformOrigin: "top left",
          },
          lift,
        ]}
      >
        <ScrollView
          contentOffset={{ x: 0, y: at.skipped }}
          scrollEnabled={at.bubble.height < held.box.height}
          showsVerticalScrollIndicator={false}
          contentInsetAdjustmentBehavior="never"
        >
          <View pointerEvents="none">{held.bubble}</View>
        </ScrollView>
      </Animated.View>
      {at.bar ? (
        <Animated.View
          accessibilityLabel="Reactions"
          className={cx(floating, "h-14 flex-row items-center rounded-full px-2")}
          style={[{ left: at.bar.x, top: at.bar.y, transformOrigin: `bottom ${side}` }, appear]}
        >
          {REACTIONS.map((emoji) => (
            <Pressable
              key={emoji}
              accessibilityRole="button"
              accessibilityLabel={emoji}
              accessibilityState={{ selected: mine === emoji }}
              onPress={() => {
                tick();
                close(() => void react(held.threadId, held.itemId, emoji));
              }}
              style={{ width: SLOT }}
              className="h-11 items-center"
            >
              {({ pressed }) => (
                <View
                  className={cx(
                    "size-11 items-center justify-center rounded-full",
                    pressed ? "bg-pressed" : mine === emoji && "bg-selected",
                  )}
                >
                  <RNText style={{ fontSize: 26, lineHeight: 33 }} allowFontScaling={false}>
                    {emoji}
                  </RNText>
                </View>
              )}
            </Pressable>
          ))}
        </Animated.View>
      ) : null}
      <Animated.View
        className={cx(floating, "overflow-hidden rounded-[32px]")}
        style={[
          {
            left: at.menu.x,
            top: at.menu.y,
            height: at.menu.height,
            width: 238 * Math.max(1, Math.min(fontScale, BAR_TEXT_GROWS)),
            transformOrigin: `top ${side}`,
          },
          appear,
        ]}
      >
        <ScrollView bounces={false} contentContainerStyle={{ paddingVertical: PADDING }}>
          {items.map((item) => (
            <View key={item.key}>
              {item.divider ? (
                <View style={{ height: DIVIDER }} className="justify-center px-6">
                  <View className="h-px bg-line-strong" />
                </View>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => close(item.onPress)}
                style={{ height: ROW }}
                className="flex-row items-center gap-3 px-6 active:bg-pressed"
              >
                {item.icon ? <Icon icon={item.icon} size={20} color={colors.ink} /> : null}
                <Text
                  className="flex-1 text-[17px]"
                  numberOfLines={1}
                  maxFontSizeMultiplier={BAR_TEXT_GROWS}
                >
                  {item.label}
                </Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

/** Quotes it in the message being written; false when it can't be, and says why. */
function quote({ threadId, itemId }: Message, part: string): boolean {
  const problem = citeProblem(threadId, part);
  if (problem) {
    toast(problem);
    return false;
  }
  tick();
  addCitation(threadId, itemId, part);
  return true;
}

/** Keeps what a sheet shows while it slides away. */
function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value && value !== last) setLast(value);
  return value ?? last;
}

function QuoteSheet({ message, onClose }: { message: Message | null; onClose: () => void }) {
  const shown = useLast(message);
  return (
    <Sheet visible={message !== null} onClose={onClose} title="Quote a part">
      <View className="gap-1.5 pb-3">
        {(shown ? messageParts(shown.text) : []).map((part, i) => (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityHint="Quotes it in your message"
            onPress={() => shown && quote(shown, part) && onClose()}
            className="rounded-xl bg-field px-3.5 py-2.5 active:bg-pressed"
          >
            <Text className="text-[15px] leading-[21px]">{part}</Text>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

/** The message as text to select natively; on iOS, what's selected can be quoted right away. */
function SelectSheet({ message, onClose }: { message: Message | null; onClose: () => void }) {
  const shown = useLast(message);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [selected, setSelected] = useState("");
  if (!message && selected) setSelected("");
  return (
    <Sheet visible={message !== null} onClose={onClose} title="Select text" scroll={false}>
      <ScrollView
        style={{ maxHeight: height * 0.88 - insets.bottom - 150 }}
        contentContainerClassName="px-5 pb-4"
      >
        {shown?.reply ? (
          <SelectableMarkdown text={shown.text} onSelect={setSelected} />
        ) : shown ? (
          <SelectableText className="text-[17px] leading-[24px]" onSelect={setSelected}>
            {shown.text}
          </SelectableText>
        ) : null}
      </ScrollView>
      {Platform.OS === "ios" ? (
        <View className="px-5 pt-3">
          <Button
            variant="primary"
            size="lg"
            icon={Quote}
            disabled={!selected.trim()}
            onPress={() => shown && quote(shown, selected) && onClose()}
          >
            {selected.trim() ? "Quote selection" : "Hold a word to select"}
          </Button>
        </View>
      ) : null}
    </Sheet>
  );
}
