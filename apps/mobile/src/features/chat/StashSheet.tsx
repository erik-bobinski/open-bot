import { shortTime } from "@open-bot/client/lib/time";
import { stashSnippet, type StashEntry } from "@open-bot/client/state/stash";
import { Bookmark, Paperclip, X } from "lucide-react-native";
import { useEffect } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { cx, Icon, Sheet } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { Text } from "./Text.tsx";

/** "Stash 3" tab on the composer's shoulder (web's StashBadge). The count pulses on each stash. */
export function StashBadge({
  count,
  open,
  pulseKey,
  onPress,
}: {
  count: number;
  open: boolean;
  pulseKey: number;
  onPress: () => void;
}) {
  const colors = useColors();
  const scale = useSharedValue(1);
  useEffect(() => {
    if (pulseKey === 0) return;
    scale.set(withSequence(withTiming(1.35, { duration: 170 }), withTiming(1, { duration: 250 })));
  }, [pulseKey, scale]);
  const pulse = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  if (count === 0) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Stashed prompts: ${count}. Open stash.`}
      onPress={onPress}
      hitSlop={{ top: 8, left: 4, right: 4 }}
      className="h-7 flex-row items-center gap-1.5 rounded-t-xl bg-card px-3 active:bg-pressed"
    >
      <Icon icon={Bookmark} size={14} color={open ? colors.ink : colors.ink60} strokeWidth={1.5} />
      <Text className={cx("text-[13.5px]", open ? "text-ink" : "text-ink-60")}>Stash</Text>
      <Animated.View style={pulse}>
        <Text className={cx("text-[13.5px] tabular-nums", open ? "text-ink" : "text-ink-60")}>
          {count}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

/**
 * The stash list (web's StashDrawer) as a sheet: tap a prompt to restore it into the composer
 * (appended to what's there), × to delete it.
 */
export function StashSheet({
  visible,
  entries,
  onRestore,
  onDelete,
  onClose,
}: {
  visible: boolean;
  entries: ReadonlyArray<StashEntry>;
  onRestore: (entry: StashEntry) => void;
  onDelete: (entry: StashEntry) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  return (
    <Sheet visible={visible} onClose={onClose} title="Stashed prompts" scroll={false}>
      <ScrollView className="max-h-[440px]" contentContainerClassName="px-3 pb-1">
        {entries.map((entry) => {
          const attached = entry.files.length + entry.droppedNames.length;
          return (
            <View key={entry.id} className="min-h-12 flex-row items-center gap-1 rounded-xl">
              <Pressable
                accessibilityRole="button"
                accessibilityHint="Restores this prompt into the composer"
                onPress={() => onRestore(entry)}
                className="min-h-12 min-w-0 flex-1 flex-row items-center gap-2 rounded-xl py-2 pr-1 pl-3 active:bg-pressed"
              >
                <Text className="min-w-0 flex-1 text-[15px]" numberOfLines={2}>
                  {stashSnippet(entry)}
                </Text>
                {attached > 0 && entry.text.trim() ? (
                  <View className="shrink-0 flex-row items-center gap-0.5">
                    <Icon icon={Paperclip} size={12} color={colors.ink60} />
                    <Text className="text-[14px] text-ink-60">{attached}</Text>
                  </View>
                ) : null}
                <Text className="shrink-0 text-[14px] text-ink-60">
                  {shortTime(entry.createdAt)}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Delete stashed prompt"
                hitSlop={4}
                onPress={() => onDelete(entry)}
                className="size-10 items-center justify-center rounded-full active:bg-pressed"
              >
                <Icon icon={X} size={16} color={colors.ink60} />
              </Pressable>
            </View>
          );
        })}
        <Text className="px-3 pt-1.5 pb-1 text-[13.5px] text-ink-60">
          Restoring adds the prompt to what’s already in the composer.
        </Text>
      </ScrollView>
    </Sheet>
  );
}
