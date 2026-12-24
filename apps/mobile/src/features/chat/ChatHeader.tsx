import { useActivity } from "@open-bot/client/state/activity";
import { isUnread, useMuted, useSeen } from "@open-bot/client/state/attention";
import { useGroups } from "@open-bot/client/state/groups";
import { Menu } from "lucide-react-native";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BAR_TEXT_GROWS, IconButton } from "../../components/ui.tsx";
import { setDrawer, useShown } from "../../navigation.ts";
import { useColors } from "../../theme.ts";
import { othersUnread } from "../home/drawer.ts";
import { Shade, SHADE_REACH } from "./Shade.tsx";
import { Text } from "./Text.tsx";

/** Opens the chat list. Its dot: something to read in another chat. */
export function ChatsButton() {
  const colors = useColors();
  const open = useShown((s) => s.threadId);
  const seen = useSeen((s) => s.seen);
  const muted = useMuted((s) => s.ids);
  const threads = useActivity((s) => s.threads);
  const groups = useGroups((s) => s.groups);
  const unread = useMemo(
    () =>
      othersUnread(
        [
          ...Object.values(threads).map((t) => ({
            id: t.id,
            unread: isUnread(t, seen),
            muted: muted.includes(t.botId),
          })),
          ...Object.values(groups).map((g) => ({
            id: g.id,
            unread: isUnread(g, seen),
            muted: muted.includes(g.id),
          })),
        ],
        open,
      ),
    [groups, muted, open, seen, threads],
  );
  return (
    <View>
      <IconButton
        label={unread ? "Open the chat list. Something is unread" : "Open the chat list"}
        icon={Menu}
        size={22}
        round
        onPress={() => setDrawer(true)}
      />
      {unread ? (
        <View
          pointerEvents="none"
          className="absolute top-0 right-0 size-3 rounded-full border-2 border-panel"
          style={{ backgroundColor: colors.blue }}
        />
      ) : null}
    </View>
  );
}

/** The row's height; the header is this plus the status bar. */
const ROW = 56;
export const useChatHeaderHeight = (): number => useSafeAreaInsets().top + ROW;

/**
 * Header: no rule, the bot (or the group) as a centred pill that opens its details, round buttons
 * either side. It floats over the chat, which scrolls underneath and fades out toward the top.
 */
export function ChatHeader({
  name,
  avatar,
  onDetails,
  children,
}: {
  name: string;
  avatar: (pressed: boolean) => ReactNode;
  onDetails: () => void;
  /** Buttons on the right. */
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const [pressed, setPressed] = useState(false);
  return (
    <View
      className="absolute inset-x-0 top-0 z-10"
      style={{ paddingTop: insets.top }}
      pointerEvents="box-none"
    >
      <Shade edge="top" height={insets.top + ROW + SHADE_REACH} />
      <View
        className="flex-row items-center gap-1.5 px-4"
        style={{ height: ROW }}
        pointerEvents="box-none"
      >
        <ChatsButton />
        <View className="flex-1" pointerEvents="none" />
        {children}
        <View
          className="absolute inset-x-[68px] top-0 bottom-0 items-center justify-center"
          pointerEvents="box-none"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name}. Show details`}
            onPress={onDetails}
            onPressIn={() => setPressed(true)}
            onPressOut={() => setPressed(false)}
            // Header pill: elevated, a fine ring, floating on a soft shadow.
            className="h-10 max-w-full flex-row items-center gap-2 rounded-full border-[0.5px] border-line-strong bg-elevated py-2 pr-3.5 pl-2 shadow-md active:bg-elevated-hover"
          >
            {avatar(pressed)}
            <Text
              className="min-w-0 shrink text-[15px] font-medium"
              numberOfLines={1}
              maxFontSizeMultiplier={BAR_TEXT_GROWS}
            >
              {name}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
