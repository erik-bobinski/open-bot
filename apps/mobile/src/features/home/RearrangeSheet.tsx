import { useActivity } from "@open-bot/client/state/activity";
import { groupTitle, useGroups } from "@open-bot/client/state/groups";
import {
  moveBot,
  type RosterRow,
  rosterRows,
  useBotOrder,
  usePinned,
} from "@open-bot/client/state/roster";
import { GripVertical } from "lucide-react-native";
import { useEffect, useMemo } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector, ScrollView } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useShallow } from "zustand/react/shallow";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { GroupAvatar } from "../../components/GroupAvatar.tsx";
import { cx, Icon, Sheet, Text } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";

const ROW = 60;

/**
 * The roster menu's "Rearrange": the pinned chats, or all the others, as a list you drag by the
 * handles, like iOS's edit mode. Each drop is saved right away.
 */
export function RearrangeSheet({
  rowId,
  onClose,
}: {
  /** The bot or group whose menu it was opened from (null = closed). */
  rowId: string | null;
  onClose: () => void;
}) {
  const { bots, threads } = useActivity(useShallow((s) => ({ bots: s.bots, threads: s.threads })));
  const groups = useGroups((s) => s.groups);
  const pinned = usePinned((s) => s.ids);
  const order = useBotOrder((s) => s.ids);
  const roster = useMemo(
    () =>
      rosterRows(Object.values(bots), Object.values(threads), Object.values(groups), pinned, order),
    [bots, threads, groups, pinned, order],
  );
  const isPinned = rowId !== null && pinned.includes(rowId);
  const part = roster.filter((row) => pinned.includes(row.id) === isPinned);
  const [one, many] = part.some((row) => row.group) ? ["chat", "chats"] : ["bot", "bots"];
  return (
    <Sheet
      visible={rowId !== null}
      onClose={onClose}
      title={isPinned ? `Rearrange pinned ${many}` : `Rearrange ${many}`}
      scroll={false}
    >
      <Text className="px-5 pb-2 text-[14px] leading-[20px] text-ink-60">
        Drag a {one} by its handle.
        {isPinned ? "" : ` Pinned ${many} stay on top.`}
      </Text>
      <ReorderList
        rows={part}
        highlight={rowId}
        onMove={(id, to) =>
          moveBot(
            roster.map((b) => b.id),
            part.map((b) => b.id),
            id,
            to,
          )
        }
      />
    </Sheet>
  );
}

function ReorderList({
  rows,
  highlight,
  onMove,
}: {
  rows: ReadonlyArray<RosterRow>;
  highlight: string | null;
  onMove: (id: string, toIndex: number) => void;
}) {
  const dragging = useSharedValue(-1); // index of the row being dragged
  const dy = useSharedValue(0);
  const native = Gesture.Native();
  const key = rows.map((b) => b.id).join(",");
  // A drop re-renders the rows at their new indexes; only then let go of the dragged one, so
  // nothing snaps back to its old slot for a frame.
  useEffect(() => {
    dragging.set(-1);
    dy.set(0);
  }, [key, dragging, dy]);

  const drop = (from: number, to: number) => {
    const row = rows[from];
    if (!row || from === to) {
      dragging.set(-1);
      dy.set(0);
      return;
    }
    onMove(row.id, to);
  };

  return (
    <GestureDetector gesture={native}>
      <ScrollView
        // Plain styles: gesture-handler's ScrollView isn't a Uniwind (className) component.
        style={{ maxHeight: 560 }}
        contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 4 }}
      >
        <View style={{ height: rows.length * ROW }}>
          {rows.map((row, index) => (
            <ReorderRow
              key={row.id}
              row={row}
              index={index}
              count={rows.length}
              highlighted={row.id === highlight}
              dragging={dragging}
              dy={dy}
              scroll={native}
              onDrop={drop}
            />
          ))}
        </View>
      </ScrollView>
    </GestureDetector>
  );
}

function ReorderRow({
  row,
  index,
  count,
  highlighted,
  dragging,
  dy,
  scroll,
  onDrop,
}: {
  row: RosterRow;
  index: number;
  count: number;
  highlighted: boolean;
  dragging: SharedValue<number>;
  dy: SharedValue<number>;
  scroll: ReturnType<typeof Gesture.Native>;
  onDrop: (from: number, to: number) => void;
}) {
  const colors = useColors();
  const name = useActivity((s) => (row.group ? groupTitle(row.group, s.bots) : row.bot.name));
  const pan = Gesture.Pan()
    .activeOffsetY([-4, 4])
    // The list mustn't scroll while a handle is being dragged.
    .blocksExternalGesture(scroll)
    .onStart(() => {
      dragging.set(index);
      dy.set(0);
    })
    .onUpdate((e) => {
      // Kept within the list.
      dy.set(Math.max(-index * ROW, Math.min((count - 1 - index) * ROW, e.translationY)));
    })
    .onEnd(() => {
      const to = Math.max(0, Math.min(count - 1, Math.round(index + dy.get() / ROW)));
      dy.set(withTiming((to - index) * ROW, { duration: 120 }));
      scheduleOnRN(onDrop, index, to);
    });

  const style = useAnimatedStyle(() => {
    const d = dragging.get();
    if (d === index) {
      return {
        transform: [{ translateY: index * ROW + dy.get() }, { scale: 1.02 }],
        zIndex: 10,
        shadowOpacity: 0.18,
      };
    }
    let shift = 0;
    if (d >= 0) {
      const target = Math.max(0, Math.min(count - 1, Math.round(d + dy.get() / ROW)));
      if (d < index && target >= index) shift = -ROW;
      else if (d > index && target <= index) shift = ROW;
    }
    return {
      transform: [{ translateY: withTiming(index * ROW + shift, { duration: 150 }) }, { scale: 1 }],
      zIndex: 0,
      shadowOpacity: 0,
    };
  });

  return (
    <Animated.View
      className="absolute inset-x-0 top-0"
      style={[
        {
          height: ROW,
          shadowColor: "#000",
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
        },
        style,
      ]}
    >
      <View
        className={cx(
          "h-full flex-row items-center gap-3 rounded-2xl pr-1 pl-2.5",
          highlighted ? "bg-card" : "bg-panel",
        )}
      >
        {row.group ? (
          <GroupAvatar group={row.group} size={36} on={highlighted ? colors.card : colors.panel} />
        ) : (
          <BlobAvatar avatar={row.bot.avatar} size={36} state="still" />
        )}
        <Text className="min-w-0 flex-1 text-[16px]" numberOfLines={1}>
          {name}
        </Text>
        <GestureDetector gesture={pan}>
          <View
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={`Move ${name}`}
            accessibilityValue={{ text: `${index + 1} of ${count}` }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={(e) => {
              // VoiceOver: swipe up / down to move it.
              if (e.nativeEvent.actionName === "decrement" && index < count - 1)
                onDrop(index, index + 1);
              if (e.nativeEvent.actionName === "increment" && index > 0) onDrop(index, index - 1);
            }}
            className="size-11 items-center justify-center"
          >
            <Icon icon={GripVertical} size={20} color={colors.ink40} />
          </View>
        </GestureDetector>
      </View>
    </Animated.View>
  );
}
