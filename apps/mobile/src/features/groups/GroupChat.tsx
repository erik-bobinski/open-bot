import type { Bot, Group } from "@open-bot/contracts";
import { isBoolean, readJson, writeJson } from "@open-bot/client/lib/storage";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { groupStatus, groupTitle, presenceText } from "@open-bot/client/state/groups";
import { useThreadViews } from "@open-bot/client/state/threads";
import { toast } from "@open-bot/client/state/toast";
import { buildGroupBlocks, type GroupBlock } from "@open-bot/client/state/transcript";
import { X } from "lucide-react-native";
import { useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { GroupAvatar, PHASE_BLOB } from "../../components/GroupAvatar.tsx";
import { cx, IconButton } from "../../components/ui.tsx";
import { navigate } from "../../navigation.ts";
import { useColors, useNameColor } from "../../theme.ts";
import { ChatHeader } from "../chat/ChatHeader.tsx";
import { BlockView } from "../chat/ChatItems.tsx";
import { ChatScroller, useChatStream, useMarkSeen } from "../chat/ChatScroller.tsx";
import { Composer } from "../chat/Composer.tsx";
import { Text } from "../chat/Text.tsx";

const NOBODY: ReadonlyArray<GroupBlock> = [];

/** A chat with several bots (web's GroupChat): every bot reads each message. */
export function GroupChat({ group }: { group: Group }) {
  const colors = useColors();
  const bots = useActivity((s) => s.bots);
  const view = useThreadViews((s) => s[group.id]);
  const streamError = useChatStream(group.id);
  useMarkSeen(group.id, group.lastSeq);

  const blocks = useMemo(() => (view ? buildGroupBlocks(view) : NOBODY), [view]);
  const members = useMemo(
    () => group.memberIds.flatMap((id) => bots[id] ?? []),
    [group.memberIds, bots],
  );
  const others = useMemo(
    () =>
      Object.values(bots)
        .filter((b) => !group.memberIds.includes(b.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [group.memberIds, bots],
  );
  const all = useMemo(() => [...members, ...others], [members, others]);
  const running = group.turns.length > 0;
  const waiting = groupStatus(group) === "waiting";
  const empty = view?.synchronized === true && blocks.length === 0 && !running;

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-panel"
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ChatHeader
        name={groupTitle(group, bots)}
        avatar={(pressed) => (
          <GroupAvatar
            group={group}
            size={24}
            on={pressed ? colors.elevatedHover : colors.elevated}
            hopping={pressed}
          />
        )}
        onDetails={() => navigate("GroupDetails", { groupId: group.id })}
      />
      <ChatScroller
        chatId={group.id}
        view={view}
        rows={blocks}
        rowKey={(b) => b.block.id}
        renderRow={(b, i) => (
          <Entry
            entry={b}
            prev={blocks[i - 1]}
            bot={b.from ? bots[b.from] : undefined}
            bots={all}
            groupId={group.id}
            waiting={waiting}
          />
        )}
        status={running ? <Presence group={group} /> : null}
        streamError={streamError}
        empty={empty ? <EmptyGroup group={group} members={members} /> : null}
        composer={(bottomInset) => (
          <>
            <UsageNote />
            <Composer
              threadId={group.id}
              botId={group.id}
              running={running}
              botName={groupTitle(group, bots)}
              mentions={{ group, members, others }}
              bottomInset={bottomInset}
            />
          </>
        )}
      />
    </KeyboardAvoidingView>
  );
}

/** One block: a bot's sit to the right of its avatar, under its name once per run. */
function Entry({
  entry,
  prev,
  bot,
  bots,
  groupId,
  waiting,
}: {
  entry: GroupBlock;
  prev: GroupBlock | undefined;
  bot: Bot | undefined;
  bots: ReadonlyArray<Bot>;
  groupId: string;
  waiting: boolean;
}) {
  const [pressed, setPressed] = useState(false);
  const nameColor = useNameColor();
  const { block, from, first, last } = entry;
  if (from === null) {
    const mine = block.type === "item" && block.item.type === "user";
    const follows = mine && prev?.block.type === "item" && prev.block.item.type === "user";
    return (
      <View className={cx(prev && (follows ? "mt-1" : "mt-4"))}>
        <BlockView
          block={block}
          threadId={groupId}
          bot={undefined}
          bots={bots}
          waiting={false}
          queued={false}
        />
      </View>
    );
  }
  const name = bot?.name ?? "Former member";
  return (
    <View className={cx("flex-row items-end gap-2", first ? "mt-4" : "mt-1")}>
      {last ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bot ? `Open ${name}'s chat` : name}
          disabled={!bot}
          hitSlop={6}
          onPress={() => bot && void openBot(bot.id).catch((e: unknown) => toast(errorText(e)))}
          onPressIn={() => setPressed(true)}
          onPressOut={() => setPressed(false)}
          className="mb-2 shrink-0"
        >
          {bot ? (
            <BlobAvatar
              avatar={bot.avatar}
              size={22}
              state="idle"
              seed={bot.id}
              hopping={pressed}
            />
          ) : (
            <View className="size-[22px] rounded-full bg-field" />
          )}
        </Pressable>
      ) : (
        <View className="w-[22px] shrink-0" />
      )}
      <View className="min-w-0 flex-1">
        {first ? (
          <Text
            className="mb-1 pl-3 text-[13px] leading-[18px]"
            style={{ color: nameColor(bot?.avatar) }}
            numberOfLines={1}
          >
            {name}
          </Text>
        ) : null}
        <BlockView
          block={block}
          threadId={groupId}
          bot={bot}
          bots={bots}
          waiting={waiting}
          queued={false}
        />
      </View>
    </View>
  );
}

/** "Alice is reading…", "Alice and Bob are working…", with the avatars of whoever's at it. */
function Presence({ group }: { group: Group }) {
  const bots = useActivity((s) => s.bots);
  const text = presenceText(group.turns, bots);
  const only = group.turns.every((t) => t.phase === "reading");
  return (
    <View
      className="mt-3 flex-row items-center gap-2"
      accessibilityLiveRegion="polite"
      accessibilityLabel={text}
    >
      <View className="shrink-0 flex-row">
        {group.turns.map((t, i) => {
          const bot = bots[t.botId];
          return bot ? (
            <View key={t.botId} className={i > 0 ? "-ml-1.5" : ""}>
              <BlobAvatar avatar={bot.avatar} size={22} state={PHASE_BLOB[t.phase]} seed={bot.id} />
            </View>
          ) : null;
        })}
      </View>
      <Animated.View
        key={text}
        // Reading often ends in silence: say it quietly, and not for a blink.
        {...(only ? { entering: FadeIn.delay(1000).duration(200) } : {})}
        className="min-w-0 shrink"
      >
        <Text className={cx("text-[14px] leading-[20px]", only ? "text-ink-40" : "text-ink-60")}>
          {text}
        </Text>
      </Animated.View>
    </View>
  );
}

function EmptyGroup({ group, members }: { group: Group; members: ReadonlyArray<Bot> }) {
  const title = useActivity((s) => groupTitle(group, s.bots));
  return (
    // Scrolls: with the keyboard up, six bots and a long purpose don't fit.
    <ScrollView
      className="flex-1"
      contentContainerClassName="grow items-center justify-center gap-1 px-4 py-6"
    >
      <GroupAvatar group={group} size={96} />
      <Text className="mt-3 max-w-full text-[17px] leading-6 font-medium" numberOfLines={1}>
        {title}
      </Text>
      {group.description ? (
        <Text className="text-center text-[14px] leading-[20px] text-ink-60">
          {group.description}
        </Text>
      ) : null}
      <View className="mt-3 flex-row flex-wrap justify-center gap-1.5">
        {members.map((bot) => (
          <View
            key={bot.id}
            className="h-7 max-w-[180px] flex-row items-center gap-1.5 rounded-full bg-field pr-2.5 pl-1.5"
          >
            <BlobAvatar avatar={bot.avatar} size={18} state="still" seed={bot.id} />
            <Text className="shrink text-[14px]" numberOfLines={1}>
              {bot.name}
            </Text>
          </View>
        ))}
      </View>
      {members.length === 0 ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => navigate("GroupSettings", { groupId: group.id })}
          className="mt-3 active:opacity-60"
        >
          <Text className="text-[14px] leading-[20px] text-link">Add a bot to start</Text>
        </Pressable>
      ) : (
        <Text className="mt-3 text-center text-[14px] leading-[20px] text-ink-40">
          {members.length > 1
            ? "Everyone reads what you write. Mention a bot with @ to ask just that one."
            : "Mention a bot with @ to bring it into the conversation."}
        </Text>
      )}
    </ScrollView>
  );
}

const NOTE_KEY = "open-bot.groupUsageNoteSeen";

/** One-time notice over the composer. */
function UsageNote() {
  const [seen, setSeen] = useState(() => readJson(NOTE_KEY, false, isBoolean));
  if (seen) return null;
  return (
    <View className="shrink-0 px-3 pb-1">
      <View className="flex-row items-center gap-2 rounded-xl bg-card py-1.5 pr-1.5 pl-3.5">
        <Text className="min-w-0 flex-1 text-[14px] leading-[20px] text-ink-60">
          Group chats use more of your usage: every bot reads each message.
        </Text>
        <IconButton
          label="Dismiss"
          icon={X}
          size={16}
          className="size-8"
          onPress={() => {
            setSeen(true);
            writeJson(NOTE_KEY, true);
          }}
        />
      </View>
    </View>
  );
}
