import type { Bot, Thread } from "@open-bot/contracts";
import { useActivity } from "@open-bot/client/state/activity";
import { useGroups } from "@open-bot/client/state/groups";
import { useBotModelSummary } from "@open-bot/client/state/providers";
import { usePhraseStep } from "@open-bot/client/state/phrases";
import { isQueued, type ThreadView } from "@open-bot/client/state/threadReducer";
import { useThreadViews } from "@open-bot/client/state/threads";
import {
  blockSide,
  buildBlocks,
  computerActive,
  turnStartedAt,
  workingPhrase,
  quietCronTurn,
} from "@open-bot/client/state/transcript";
import { useRoute, type RouteProp } from "@react-navigation/native";
import { Monitor } from "lucide-react-native";
import { useMemo } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BlobAvatar, blobStateFor } from "../../components/BlobAvatar.tsx";
import { LiveText } from "../../components/LiveText.tsx";
import { cx, IconButton, Spinner } from "../../components/ui.tsx";
import { navigate, openComputerFor, type RootStackParams } from "../../navigation.ts";
import { useColors } from "../../theme.ts";
import { GroupChat } from "../groups/GroupChat.tsx";
import { BackButton, ChatHeader } from "./ChatHeader.tsx";
import { BlockView } from "./ChatItems.tsx";
import { ChatScroller, useChatStream, useMarkSeen } from "./ChatScroller.tsx";
import { Composer } from "./Composer.tsx";
import { Text } from "./Text.tsx";

/** The open chat: a bot's, or a group's (they share the id space). */
export function ChatScreen() {
  const { threadId } = useRoute<RouteProp<RootStackParams, "Chat">>().params;
  const group = useGroups((s) => s.groups[threadId]);
  return group ? (
    <GroupChat key={threadId} group={group} />
  ) : (
    <BotChat key={threadId} threadId={threadId} />
  );
}

/**
 * One bot's chat (web's ChatView): header with back, the bot (→ details) and the computer;
 * the live transcript (resumes from the last seq seen, marks the chat read while it's on screen);
 * the composer pinned above the keyboard.
 */
function BotChat({ threadId }: { threadId: string }) {
  const thread = useActivity((s) => s.threads[threadId]);
  const bot = useActivity((s) => (thread ? s.bots[thread.botId] : undefined));
  const activityReady = useActivity((s) => s.ready);
  // An id that isn't a bot's chat may be a group's (a tapped notification can beat the groups in).
  const groupsSettled = useGroups((s) => s.settled);
  const view = useThreadViews((s) => s[threadId]);
  const insets = useSafeAreaInsets();
  const colors = useColors();
  // Not a bot's chat (it may be a group's that isn't in yet): nothing to stream.
  const streamError = useChatStream(thread ? threadId : null);
  useMarkSeen(threadId, thread?.lastSeq);

  if (!thread || !bot) {
    return (
      <View className="flex-1 bg-panel" style={{ paddingTop: insets.top }}>
        <View className="h-14 flex-row items-center px-2.5">
          <BackButton />
        </View>
        <View className="flex-1 items-center justify-center">
          {activityReady && groupsSettled ? (
            <Text className="text-[15px] text-ink-60">This chat no longer exists.</Text>
          ) : (
            <Spinner />
          )}
        </View>
      </View>
    );
  }

  const active = computerActive(view);
  return (
    <KeyboardAvoidingView
      className="flex-1 bg-panel"
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ChatHeader
        name={bot.name}
        avatar={(pressed) => (
          <BlobAvatar
            avatar={bot.avatar}
            size={24}
            state={blobStateFor(thread.status)}
            seed={bot.id}
            hopping={pressed}
          />
        )}
        onDetails={() => navigate("BotDetails", { botId: bot.id })}
      >
        <IconButton
          label={active ? `${bot.name} is using the computer` : "Open computer"}
          icon={Monitor}
          round
          {...(active ? { color: colors.purple } : {})}
          onPress={() => openComputerFor(bot)}
        />
      </ChatHeader>
      <Transcript bot={bot} thread={thread} view={view} streamError={streamError} />
    </KeyboardAvoidingView>
  );
}

function Transcript({
  bot,
  thread,
  view,
  streamError,
}: {
  bot: Bot;
  thread: Thread;
  view: ThreadView | undefined;
  streamError: string | null;
}) {
  const blocks = useMemo(() => (view ? buildBlocks(view) : []), [view]);
  const running =
    view?.activeTurnId != null || thread.status === "running" || thread.status === "waiting";
  const waiting = thread.status === "waiting";
  const empty = view?.synchronized === true && blocks.length === 0 && !running;

  return (
    <ChatScroller
      chatId={thread.id}
      view={view}
      rows={blocks}
      rowKey={(block) => block.id}
      renderRow={(block, i) => {
        const prev = blocks[i - 1];
        const side = blockSide(block);
        const tight = prev !== undefined && side !== "center" && blockSide(prev) === side;
        return (
          <View className={cx(i === 0 ? "" : tight ? "mt-1" : "mt-3")}>
            <BlockView
              block={block}
              threadId={thread.id}
              bot={bot}
              waiting={waiting}
              queued={Boolean(view && block.type === "item" && isQueued(block.item, view))}
            />
          </View>
        );
      }}
      // A cron run works quietly: no "Thinking…" unless it needs you.
      status={
        waiting || (running && !quietCronTurn(view)) ? (
          <LiveStatus bot={bot} thread={thread} view={view} />
        ) : null
      }
      streamError={streamError}
      empty={empty ? <EmptyChat bot={bot} /> : null}
      composer={(bottomInset) => (
        <Composer
          threadId={thread.id}
          botId={bot.id}
          running={running}
          botName={bot.name}
          bottomInset={bottomInset}
        />
      )}
    />
  );
}

/** The avatar is the typing indicator; a short phrase says what's happening, in its own way. */
function LiveStatus({
  bot,
  thread,
  view,
}: {
  bot: Bot;
  thread: Thread;
  view: ThreadView | undefined;
}) {
  const step = usePhraseStep(turnStartedAt(view));
  const waiting = thread.status === "waiting";
  const phrase = workingPhrase(view, step);
  const asking = "Permission required";
  const plain = waiting ? asking : `${phrase.plain}…`;
  return (
    <View
      className="mt-3 flex-row items-center gap-2"
      accessible
      accessibilityLiveRegion="polite"
      accessibilityLabel={plain}
      accessibilityHint={waiting || phrase.generic ? undefined : phrase.detail}
    >
      <BlobAvatar
        avatar={bot.avatar}
        size={28}
        state={waiting ? "waiting" : phrase.work === "thinking" ? "thinking" : "working"}
        seed={bot.id}
      />
      <LiveText
        text={waiting ? asking : `${phrase.text}…`}
        plain={plain}
        delayed={!waiting && phrase.generic}
        still={waiting || phrase.work === "secret"}
      />
    </View>
  );
}

function EmptyChat({ bot }: { bot: Bot }) {
  const summary = useBotModelSummary(bot);
  // Not a scroll view, so a tap here wouldn't dismiss the keyboard the way the message list does.
  return (
    <Pressable
      accessible={false}
      onPress={Keyboard.dismiss}
      className="flex-1 items-center justify-center gap-1 px-4 py-10"
    >
      <BlobAvatar avatar={bot.avatar} size={96} state="idle" seed={bot.id} />
      <Text className="mt-3 max-w-full text-[17px] leading-6 font-medium" numberOfLines={1}>
        {bot.name}
      </Text>
      <Text className="text-center text-[14px] leading-[20px] text-ink-60">{summary}</Text>
      <Text
        className="max-w-full font-mono text-[13px] leading-[18px] text-ink-40"
        numberOfLines={1}
        ellipsizeMode="middle"
      >
        {bot.cwd}
      </Text>
    </Pressable>
  );
}
