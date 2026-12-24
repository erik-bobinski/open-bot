import { markdownPreview } from "@open-bot/client/lib/preview";
import { react } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { removeCitation, setCitationComment, useCitations } from "@open-bot/client/state/citations";
import { useThreadViews } from "@open-bot/client/state/threads";
import { shownReactions } from "@open-bot/client/state/transcript";
import * as Haptics from "expo-haptics";
import { Reply, X } from "lucide-react-native";
import { Pressable, Text as RNText, TextInput, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { cx, Icon } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { Text } from "./Text.tsx";

export const tick = () => void Haptics.selectionAsync().catch(() => {});

/** The emojis on a message, on its lower edge (web's Reactions.tsx). Yours goes with a tap. */
export function ReactionChips({
  threadId,
  itemId,
  yours,
}: {
  threadId: string;
  itemId: string;
  /** It's a message of yours: the chips are the bots'. */
  yours: boolean;
}) {
  const reactions = useThreadViews((s) => s[threadId]?.reactions[itemId]);
  const bots = useActivity((s) => s.bots);
  const botId = useActivity((s) => s.threads[threadId]?.botId);
  const shown = shownReactions(
    reactions,
    (who) => bots[who === "bot" ? (botId ?? "") : who]?.name ?? "A bot",
  );
  if (!shown.length) return null;
  return (
    <View className={cx("z-[1] -mt-2 flex-row gap-1", yours ? "mr-3 self-end" : "ml-3 self-start")}>
      {shown.map(({ emoji, by, mine }) => (
        <Animated.View key={emoji} entering={FadeIn.duration(140)}>
          <Pressable
            disabled={!mine}
            accessibilityRole={mine ? "button" : "text"}
            accessibilityLabel={`${emoji} by ${by}`}
            {...(mine ? { accessibilityHint: "Takes your reaction back" } : {})}
            hitSlop={8}
            onPress={() => {
              tick();
              void react(threadId, itemId, emoji);
            }}
            className="h-[26px] min-w-[30px] items-center justify-center rounded-full border-2 border-panel bg-elevated px-1.5 active:bg-elevated-hover"
          >
            <RNText style={{ fontSize: 13, lineHeight: 17 }} allowFontScaling={false}>
              {emoji}
            </RNText>
          </Pressable>
        </Animated.View>
      ))}
    </View>
  );
}

/** What the next message answers: a whole message, or quoted parts with a comment on each. */
export function PendingCitations({ threadId }: { threadId: string }) {
  const colors = useColors();
  const citations = useCitations((s) => s[threadId]);
  if (!citations?.length) return null;
  return (
    <View className="mb-2 gap-1.5" accessibilityLabel="Answering">
      {citations.map((c) => (
        <View key={c.id} className="flex-row items-start gap-2 rounded-xl bg-field px-3 py-2">
          {c.whole ? (
            <View className="mt-0.5">
              <Icon icon={Reply} size={16} color={colors.ink40} />
            </View>
          ) : null}
          <View className="min-w-0 flex-1">
            {c.whole ? (
              <Text className="text-[14px] leading-[20px] text-ink-60" numberOfLines={1}>
                <Text className="text-[14px] leading-[20px]">Replying to </Text>
                {markdownPreview(c.text) || c.text}
              </Text>
            ) : (
              <>
                <Text
                  className="border-l-2 border-ink-15 pl-2 text-[13.5px] leading-[20px] text-ink-60"
                  numberOfLines={2}
                >
                  {c.text}
                </Text>
                <TextInput
                  value={c.comment}
                  onChangeText={(value) => setCitationComment(threadId, c.id, value)}
                  placeholder="Add an optional comment…"
                  placeholderTextColor={colors.ink40}
                  selectionColor={colors.focus}
                  accessibilityLabel="Comment on the quoted part"
                  className="mt-1 py-0.5 text-[15px] text-ink"
                />
              </>
            )}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={c.whole ? "Don't reply to it" : "Remove the quote"}
            hitSlop={8}
            onPress={() => removeCitation(threadId, c.id)}
            className="mt-0.5 rounded-md active:bg-pressed"
          >
            <Icon icon={X} size={16} color={colors.ink40} />
          </Pressable>
        </View>
      ))}
    </View>
  );
}
