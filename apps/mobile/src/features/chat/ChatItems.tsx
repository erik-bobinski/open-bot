import {
  type AvatarColor,
  mentionParts,
  type ApprovalDecision,
  type Bot,
  type ToolKind,
} from "@open-bot/contracts";
import { addPermissionRules } from "@open-bot/client/state/gatewaySettings";
import { toast } from "@open-bot/client/state/toast";
import { markdownPreview } from "@open-bot/client/lib/preview";
import { stampTime } from "@open-bot/client/lib/time";
import { BUBBLE_COLORS } from "@open-bot/client/avatar";
import { call } from "@open-bot/client/rpc/gateway";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity, useOtherBots } from "@open-bot/client/state/activity";
import { groupTitle, useGroups } from "@open-bot/client/state/groups";
import type { ChatItem } from "@open-bot/client/state/threadReducer";
import {
  turnErrorText,
  approvalPresentation,
  firstLine,
  friendlyToolTitle,
  isComputerTool,
  type Block,
  type StepItem,
} from "@open-bot/client/state/transcript";
import * as Haptics from "expo-haptics";
import {
  Ban,
  Bot as BotIcon,
  Brain,
  KeyRound,
  Check,
  ChevronRight,
  Clock,
  FileText,
  Globe,
  MessageSquare,
  Monitor,
  Pause,
  Plug,
  Reply,
  SquareTerminal,
  type LucideIcon,
  UsersRound,
  Wrench,
  X,
} from "lucide-react-native";
import { memo, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { GroupAvatar } from "../../components/GroupAvatar.tsx";
import { Button, cx, Icon } from "../../components/ui.tsx";
import { navigate, openComputerFor, openThread } from "../../navigation.ts";
import { useColors } from "../../theme.ts";
import { CardView } from "./CardView.tsx";
import { Markdown } from "./Markdown.tsx";
import { Mention } from "./Mention.tsx";
import { ReactionChips } from "./MessageActions.tsx";
import { MessageAttachments } from "./MessageAttachments.tsx";
import { HeldBubble } from "./MessageMenu.tsx";
import { SecretCard } from "./SecretCard.tsx";
import { SentAt } from "./swipes.tsx";
import { LinkedText, MessageText, Text } from "./Text.tsx";

/** Port of web's ChatItems.tsx: one transcript block (bubble, activity log, card or line). */
type Item<T extends ChatItem["type"]> = Extract<ChatItem, { type: T }>;

export const toolIcon: Record<ToolKind, LucideIcon> = {
  command: SquareTerminal,
  file: FileText,
  mcp: Plug,
  web: Globe,
  agent: BotIcon,
  other: Wrench,
};

/** Web's tiny `size-3` spinner. */
export function SmallSpinner({ size = 12 }: { size?: number }) {
  const colors = useColors();
  return (
    <View style={{ width: size, height: size }} className="items-center justify-center">
      <ActivityIndicator
        size="small"
        color={colors.ink40}
        style={{ transform: [{ scale: size / 20 }] }}
      />
    </View>
  );
}

export const BlockView = memo(function BlockView({
  block,
  threadId,
  bot,
  bots,
  queued,
  waiting,
}: {
  block: Block;
  threadId: string;
  /** The chat's bot; in a group, whoever the block is from (none: the user, or a former member). */
  bot: Bot | undefined;
  /** Group chats: the bots your @mentions can mean. */
  bots?: ReadonlyArray<Bot> | undefined;
  queued: boolean;
  waiting: boolean;
}) {
  switch (block.type) {
    case "cron":
      return <CronCaption name={block.name} />;
    case "time":
      return (
        <Text className="py-2 text-center text-[13px] leading-[18px] text-ink-60">
          {stampTime(block.at)}
        </Text>
      );
    case "activity":
      return <ActivityBlock steps={block.steps} live={block.live} waiting={waiting} />;
    case "computer":
      return <ComputerLine status={block.status} count={block.count} bot={bot} />;
    case "memory":
      return <MemoryLine action={block.action} text={block.text} />;
    case "ask":
      return <AskRow block={block} bot={bot} />;
    case "group":
      return <GroupToolRow block={block} />;
    case "card":
      return <CardView card={block.card} />;
    case "item":
      switch (block.item.type) {
        case "user":
          return block.item.fromBot ? (
            <FromBotBubble
              item={block.item}
              threadId={threadId}
              from={block.item.fromBot}
              queued={queued}
            />
          ) : (
            <UserBubble
              item={block.item}
              threadId={threadId}
              queued={queued}
              bots={bots}
              color={bots ? undefined : bot?.avatar.color}
            />
          );
        case "assistant":
          return <AssistantBubble item={block.item} threadId={threadId} botId={bot?.id} />;
        case "approval":
          return (
            <ApprovalCard item={block.item} threadId={threadId} botName={bot?.name ?? "A bot"} />
          );
        case "secret":
          return <SecretCard item={block.item} threadId={threadId} />;
        case "turnError":
          return <TurnErrorLine item={block.item} cron={block.cron} />;
        case "notice":
          return <NoticeLine item={block.item} />;
        case "member":
          return (
            <NewsLine>
              {block.item.bot.name} was{" "}
              {block.item.change === "added" ? "added to" : "removed from"} the chat
            </NewsLine>
          );
        case "renamed":
          return (
            <NewsLine>
              {block.item.name ? `Renamed to “${block.item.name}”` : "The group's name was removed"}
            </NewsLine>
          );
      }
  }
});

/** Group news: centered, quiet. */
function NewsLine({ children }: { children: ReactNode }) {
  return (
    <Text className="px-4 py-1 text-center text-[13px] leading-[18px] text-ink-60">{children}</Text>
  );
}

function UserBubble({
  item,
  threadId,
  queued,
  bots,
  color,
}: {
  item: Item<"user">;
  threadId: string;
  queued: boolean;
  bots?: ReadonlyArray<Bot> | undefined;
  /** The bot's: your messages to it are in it. */
  color?: AvatarColor | undefined;
}) {
  const colors = useColors();
  const bubble = color ? BUBBLE_COLORS[color] : null;
  return (
    <View className="flex-row justify-end">
      <View className="max-w-[88%] min-w-0 items-end gap-1.5">
        {item.cron ? (
          <View className="flex-row items-center gap-1 px-1">
            <Icon icon={Clock} size={12} color={colors.ink40} />
            <Text className="text-[13px] text-ink-40">Cron · {item.cron.name}</Text>
          </View>
        ) : null}
        {item.attachments?.length ? (
          <View className="w-[320px] max-w-full min-w-0 gap-1.5">
            <MessageAttachments files={item.attachments} threadId={threadId} />
          </View>
        ) : null}
        {item.citations?.length
          ? item.citations.map((c, i) => (
              <View key={i} className="max-w-full rounded-xl bg-card px-2.5 py-1.5">
                {c.whole ? (
                  <View className="flex-row items-center gap-1.5">
                    <Icon icon={Reply} size={13} color={colors.ink60} />
                    <Text
                      className="shrink text-[13.5px] leading-[20px] text-ink-60"
                      numberOfLines={1}
                    >
                      {markdownPreview(c.text) || c.text}
                    </Text>
                  </View>
                ) : (
                  <Text
                    className="border-l-2 border-ink-15 pl-2 text-[13.5px] leading-[20px] text-ink-60"
                    numberOfLines={2}
                  >
                    {c.text}
                  </Text>
                )}
                {c.comment ? (
                  <Text className="mt-0.5 text-[14px] leading-[20px]">{c.comment}</Text>
                ) : null}
              </View>
            ))
          : null}
        {item.text ? (
          <HeldBubble
            message={{
              threadId,
              itemId: item.id,
              text: item.text,
              at: item.at,
              yours: true,
              reply: false,
            }}
            className="max-w-full rounded-[20px] bg-bubble-user px-3.5 py-2"
            style={bubble ? { backgroundColor: bubble.background } : undefined}
          >
            {(hold) => (
              <MessageText
                className="text-[17px] leading-[24px] text-bubble-user-fg"
                style={bubble ? { color: bubble.text } : undefined}
              >
                {(bots
                  ? mentionParts(item.text, bots)
                  : [{ type: "text" as const, text: item.text }]
                ).map((part, i) =>
                  part.type === "mention" ? (
                    <Mention key={i} id={part.id} text={part.text} onBubble onHold={hold} />
                  ) : (
                    <LinkedText key={i} text={part.text} onHold={hold} />
                  ),
                )}
              </MessageText>
            )}
          </HeldBubble>
        ) : null}
        <ReactionChips threadId={threadId} itemId={item.id} yours />
        {queued ? <Text className="px-1 text-[13px] text-ink-60">Queued</Text> : null}
      </View>
      <SentAt at={item.at} />
    </View>
  );
}

const open = (botId: string) => void openBot(botId).catch((e: unknown) => toast(errorText(e)));
/** The bot that sent it (ask_bot), when it's still around. */
const useBotById = (id: string) => useActivity((s) => s.bots[id]);
/** A bot by the name another bot used for it. */
const useBotByName = (name: string) =>
  useActivity((s) => {
    const wanted = name.trim().toLowerCase();
    return Object.values(s.bots).find((b) => b.name.trim().toLowerCase() === wanted);
  });

/** Another bot's question (ask_bot): on the left, from that bot, with its avatar. */
function FromBotBubble({
  item,
  threadId,
  from,
  queued,
}: {
  item: Item<"user">;
  threadId: string;
  from: { readonly id: string; readonly name: string };
  queued: boolean;
}) {
  const colors = useColors();
  const sender = useBotById(from.id);
  const name = sender?.name ?? from.name;
  return (
    <View className="flex-row items-start gap-2">
      {sender ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${name}'s chat`}
          onPress={() => open(sender.id)}
          className="mt-5"
        >
          <BlobAvatar avatar={sender.avatar} size={24} state="still" seed={sender.id} />
        </Pressable>
      ) : (
        <View className="mt-6">
          <Icon icon={BotIcon} size={20} color={colors.ink40} />
        </View>
      )}
      <View className="max-w-[88%] min-w-0 items-start gap-1">
        <Text className="px-1 text-[13px] leading-[18px] text-ink-40">From {name}</Text>
        <HeldBubble
          message={{
            threadId,
            itemId: item.id,
            text: item.text,
            at: item.at,
            yours: false,
            reply: false,
          }}
          className="max-w-full rounded-[20px] bg-card px-3.5 py-2"
        >
          {(hold) => (
            <MessageText className="text-[17px] leading-[24px]">
              <LinkedText text={item.text} onHold={hold} />
            </MessageText>
          )}
        </HeldBubble>
        {queued ? <Text className="px-1 text-[13px] text-ink-60">Queued</Text> : null}
      </View>
      <SentAt at={item.at} />
    </View>
  );
}

/**
 * "Asked Research · what's the status of…" in the asking bot's chat: tap to see the answer, and
 * open that bot's chat from there (or from its avatar).
 */
function AskRow({ block, bot }: { block: Extract<Block, { type: "ask" }>; bot: Bot | undefined }) {
  const colors = useColors();
  const canGroup = useGroups((s) => s.ready);
  const [expanded, setExpanded] = useState(false);
  const target = useBotByName(block.botName);
  const named = useOtherBots(target?.id);
  const name = target?.name ?? block.botName;
  const question = firstLine(block.question);
  return (
    <View className="max-w-[85%] min-w-0 items-start">
      <View className="max-w-full min-w-0 flex-row items-center gap-1 px-1">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${name}'s chat`}
          disabled={!target}
          onPress={() => target && open(target.id)}
          hitSlop={{ top: 6, bottom: 6 }}
          className="shrink-0 flex-row items-center gap-1.5"
        >
          {target ? (
            <BlobAvatar avatar={target.avatar} size={16} state="still" seed={target.id} />
          ) : (
            <Icon icon={BotIcon} size={14} color={colors.ink60} strokeWidth={1.5} />
          )}
          <Text className="text-[13.5px] leading-[20px] text-ink-60">Asked {name}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={expanded ? "Hide the answer" : "Show the answer"}
          onPress={() => setExpanded((o) => !o)}
          hitSlop={{ top: 6, bottom: 6 }}
          className="min-w-0 shrink flex-row items-center gap-1"
        >
          {question ? (
            <Text
              className="min-w-0 shrink text-[13.5px] leading-[20px] text-ink-40"
              numberOfLines={1}
            >
              · {question}
            </Text>
          ) : null}
          {block.status === "running" ? (
            <SmallSpinner />
          ) : block.status === "failed" ? (
            <Icon icon={X} size={14} color={colors.red} />
          ) : (
            <View style={{ transform: [{ rotate: expanded ? "90deg" : "0deg" }] }}>
              <Icon icon={ChevronRight} size={14} color={colors.ink40} />
            </View>
          )}
        </Pressable>
      </View>
      {expanded ? (
        <Animated.View
          entering={FadeIn.duration(140)}
          className="mt-1 mb-1 ml-1 w-full gap-2 border-l border-ink-10 pl-3"
        >
          {block.question.includes("\n") ? (
            <Text className="text-[14px] leading-[20px] text-ink-40">{block.question}</Text>
          ) : null}
          {block.reply ? (
            <Markdown text={block.reply} tone="muted" bots={named} />
          ) : (
            <Text className="text-[14px] leading-[20px] text-ink-40">Waiting for {name}…</Text>
          )}
          {target ? (
            <View className="flex-row flex-wrap gap-2">
              <Button size="sm" variant="tonal" onPress={() => open(target.id)}>
                {`Open ${name}'s chat`}
              </Button>
              {canGroup && bot && block.status === "done" ? (
                <Button
                  size="sm"
                  variant="tonal"
                  onPress={() =>
                    navigate("NewGroup", {
                      memberIds: [bot.id, target.id],
                      draft: `Picking up from here: ${bot.name} asked ${name} “${question}” and ${name} answered “${firstLine(block.reply ?? "")}”\n\n`,
                    })
                  }
                >
                  Continue as group chat
                </Button>
              ) : null}
            </View>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

/** "Created group chat · Trip" (web's GroupToolRow): opens it, while it exists. */
function GroupToolRow({ block }: { block: Extract<Block, { type: "group" }> }) {
  const colors = useColors();
  const group = useGroups((s) => s.groups[block.groupId]);
  const title = useActivity((s) => (group ? groupTitle(group, s.bots) : block.name));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${block.action} ${title}`}
      accessibilityHint={group ? "Opens the group chat" : "It was deleted"}
      disabled={!group}
      onPress={() => openThread(block.groupId)}
      className={cx(
        "max-w-[85%] flex-row items-center gap-2.5 self-start rounded-2xl bg-card py-2 pr-3 pl-2.5 active:bg-elevated-hover",
        !group && "opacity-60",
      )}
    >
      {({ pressed }) => (
        <>
          {group ? (
            <GroupAvatar
              group={group}
              size={28}
              on={pressed ? colors.elevatedHover : colors.card}
            />
          ) : (
            <Icon icon={UsersRound} size={18} color={colors.ink40} strokeWidth={1.5} />
          )}
          <View className="min-w-0 shrink">
            <Text className="text-[13px] leading-[18px] text-ink-60">{block.action}</Text>
            <Text className="text-[15px] leading-5" numberOfLines={1}>
              {title}
            </Text>
          </View>
          {group ? <Icon icon={ChevronRight} size={16} color={colors.ink40} /> : null}
        </>
      )}
    </Pressable>
  );
}

function AssistantBubble({
  item,
  threadId,
  botId,
}: {
  item: Item<"assistant">;
  threadId: string;
  /** Who said it. */
  botId: string | undefined;
}) {
  const named = useOtherBots(botId);
  if (!item.text.trim()) return null;
  return (
    <View>
      <View className="max-w-[88%] min-w-0 items-start self-start">
        <HeldBubble
          message={{
            threadId,
            itemId: item.id,
            text: item.text,
            at: item.at,
            yours: false,
            reply: true,
          }}
          disabled={item.streaming}
          className="max-w-full min-w-0 rounded-[20px] bg-bubble-bot px-3.5 py-2"
        >
          {(hold) => <Markdown text={item.text} bots={named} onHold={hold} />}
        </HeldBubble>
        <ReactionChips threadId={threadId} itemId={item.id} yours={false} />
      </View>
      <SentAt at={item.at} />
    </View>
  );
}

// ── activity (collapsed tool log) ─────────────────────────────────────────────
function ActivityBlock({
  steps,
  live,
  waiting,
}: {
  steps: ReadonlyArray<StepItem>;
  live: boolean;
  waiting: boolean;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const n = steps.length;
  const failed = steps.filter(
    (s) => s.type === "tool" && s.status === "failed" && !s.denied,
  ).length;
  return (
    <View className="items-start">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        hitSlop={{ top: 6, bottom: 6 }}
        className="-ml-1 h-7 flex-row items-center gap-1 rounded-lg px-1.5 active:bg-pressed"
      >
        <View style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}>
          <Icon icon={ChevronRight} size={14} color={colors.ink40} />
        </View>
        <Text className="text-[14px] text-ink-40">
          {open ? "Hide activity" : `Show activity (${n} ${n === 1 ? "step" : "steps"})`}
          {failed > 0 && !open ? (
            <Text className="text-[14px] text-red"> · {failed} failed</Text>
          ) : null}
        </Text>
        {live && !open ? (
          <View className="ml-1">
            {waiting ? <Icon icon={Pause} size={12} color={colors.ink40} /> : <SmallSpinner />}
          </View>
        ) : null}
      </Pressable>
      {open ? (
        <Animated.View
          entering={FadeIn.duration(140)}
          className="mt-1 mb-1 ml-1 w-full max-w-[85%] gap-0.5 border-l border-ink-10 pl-3"
        >
          {steps.map((step) =>
            step.type === "tool" ? (
              <StepTool key={step.id} item={step} paused={waiting && live} />
            ) : (
              <StepThought key={step.id} item={step} />
            ),
          )}
        </Animated.View>
      ) : null}
    </View>
  );
}

function Pre({ text, maxHeight }: { text: string; maxHeight: number }) {
  return (
    <ScrollView
      nestedScrollEnabled
      style={{ maxHeight }}
      className="rounded-lg border-[0.5px] border-ink-10 bg-inset"
      contentContainerClassName="px-2.5 py-1.5"
    >
      <Text selectable className="font-mono text-[13px] leading-[19px] text-ink-60">
        {text}
      </Text>
    </ScrollView>
  );
}

function StepTool({ item, paused }: { item: Item<"tool">; paused: boolean }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const ToolIcon = isComputerTool(item) ? Monitor : toolIcon[item.kind];
  const hasOutput = item.output !== null && item.output.trim().length > 0;
  const expandable = hasOutput || item.input.length > 60;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={expandable ? { expanded: open } : undefined}
        disabled={!expandable}
        onPress={() => setOpen((o) => !o)}
        className="min-h-8 w-full min-w-0 flex-row items-center gap-2 rounded-lg px-2 py-1 active:bg-pressed"
      >
        <Icon icon={ToolIcon} size={14} color={colors.ink40} strokeWidth={1.5} />
        <Text className="shrink-0 text-[14px]">{friendlyToolTitle(item.title)}</Text>
        <Text className="min-w-0 flex-1 font-mono text-[13px] text-ink-40" numberOfLines={1}>
          {item.input}
        </Text>
        {item.denied ? (
          <Icon icon={Ban} size={14} color={colors.ink60} />
        ) : item.status === "running" ? (
          paused ? (
            <Icon icon={Pause} size={12} color={colors.ink40} />
          ) : (
            <SmallSpinner />
          )
        ) : item.status === "completed" ? (
          <Icon icon={Check} size={14} color={colors.green} />
        ) : (
          <Icon icon={X} size={14} color={colors.red} />
        )}
      </Pressable>
      {open ? (
        <View className="mx-2 mt-1 mb-1.5 gap-1">
          {item.input ? <Pre text={item.input} maxHeight={160} /> : null}
          {hasOutput ? <Pre text={item.output ?? ""} maxHeight={288} /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** A thought (reasoning) or a note (text the bot wrote along the way, not its final reply). */
function StepThought({ item }: { item: Item<"reasoning" | "assistant"> }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const first =
    item.text
      .trim()
      .split("\n")[0]
      ?.replace(/^\*\*|\*\*$/g, "") ?? "";
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        className="min-h-8 w-full min-w-0 flex-row items-center gap-2 rounded-lg px-2 py-1 active:bg-pressed"
      >
        <Icon
          icon={item.type === "assistant" ? MessageSquare : Brain}
          size={14}
          color={colors.ink40}
          strokeWidth={1.5}
        />
        <Text className="shrink-0 text-[14px]">
          {item.type === "assistant" ? "Note" : "Thought"}
        </Text>
        <Text className="min-w-0 flex-1 text-[13px] text-ink-40" numberOfLines={1}>
          {first}
        </Text>
      </Pressable>
      {open ? (
        <View className="mx-2 mt-1 mb-1.5">
          <Markdown text={item.text} tone="muted" />
        </View>
      ) : null}
    </View>
  );
}

/** "Remembered · prefers pnpm" — a bot quietly noting something for next time. */
function MemoryLine({ action, text }: { action: string; text: string }) {
  const colors = useColors();
  return (
    <View
      accessibilityLabel={text ? `${action}: ${text}` : action}
      className="max-w-[85%] flex-row items-center gap-1.5 px-1"
    >
      <Icon
        icon={action === "Used vault item" ? KeyRound : Brain}
        size={14}
        color={colors.ink60}
        strokeWidth={1.5}
      />
      <Text className="shrink-0 text-[13.5px] leading-[20px] text-ink-60">{action}</Text>
      {text ? (
        <Text className="min-w-0 shrink text-[13.5px] leading-[20px] text-ink-40" numberOfLines={1}>
          · {text}
        </Text>
      ) : null}
    </View>
  );
}

function ComputerLine({
  status,
  count,
  bot,
}: {
  status: "running" | "done" | "failed";
  count: number;
  bot: Bot | undefined;
}) {
  const colors = useColors();
  return (
    <View className="max-w-full flex-row items-center gap-2.5 self-start rounded-2xl bg-card py-1.5 pr-1.5 pl-3">
      <Icon icon={Monitor} size={18} color={status === "running" ? colors.purple : colors.ink60} />
      <Text className="text-[15px]">
        Computer
        <Text className="text-[15px] text-ink-60">
          {" · "}
          {status === "running" ? "Working" : status === "failed" ? "Stopped" : "Done"}
        </Text>
      </Text>
      <Button
        size="sm"
        variant="tonal"
        accessibilityHint={`${count} computer ${count === 1 ? "action" : "actions"}`}
        disabled={!bot}
        onPress={() => bot && openComputerFor(bot)}
      >
        Open computer
      </Button>
    </View>
  );
}

// ── approval ──────────────────────────────────────────────────────────────────
const decisionInfo: Record<ApprovalDecision, { label: string; denied: boolean }> = {
  allow: { label: "Allowed once", denied: false },
  "allow-session": { label: "Allowed for this chat", denied: false },
  deny: { label: "Denied", denied: true },
};

function ApprovalCard({
  item,
  threadId,
  botName,
}: {
  item: Item<"approval">;
  threadId: string;
  botName: string;
}) {
  const colors = useColors();
  const [sending, setSending] = useState<ApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { sentence, detail, warning } = approvalPresentation(item, botName);
  const rules = item.rules ?? [];

  const respond = async (decision: ApprovalDecision) => {
    setSending(decision);
    setError(null);
    void Haptics.selectionAsync().catch(() => {});
    try {
      await call((c) =>
        c["threads.respondApproval"]({ threadId, requestId: item.requestId, decision }),
      );
    } catch (e) {
      setError(errorText(e));
      setSending(null);
    }
  };

  const always = async () => {
    setSending("allow");
    setError(null);
    try {
      await addPermissionRules("allow", rules);
      await call((c) =>
        c["threads.respondApproval"]({ threadId, requestId: item.requestId, decision: "allow" }),
      );
      toast("Bots won't ask for that again. Change it in Settings → Permissions.");
    } catch (e) {
      setError(errorText(e));
      setSending(null);
    }
  };

  if (item.decision) {
    const base = decisionInfo[item.decision];
    const info = item.rule
      ? { label: base.denied ? "Denied by your rule" : "Allowed by your rule", denied: base.denied }
      : base;
    return (
      <View className="max-w-[85%] min-w-0 flex-row items-center gap-1.5 px-1">
        <Icon
          icon={info.denied ? Ban : Check}
          size={14}
          color={colors.ink40}
          strokeWidth={info.denied ? 1.5 : 2}
        />
        <Text className="shrink-0 text-[14px] leading-[20px] text-ink-60">{info.label}</Text>
        <Text className="min-w-0 shrink text-[14px] leading-[20px] text-ink-40" numberOfLines={1}>
          · <Text className="font-mono text-[13px] text-ink-40">{detail || sentence}</Text>
        </Text>
      </View>
    );
  }

  return (
    <Animated.View
      entering={FadeInDown.duration(220)}
      accessibilityLabel="Permission required"
      className="w-full rounded-2xl border border-line-strong bg-card p-3"
    >
      <Text className="text-[15px] leading-[22px] font-semibold">{sentence}</Text>
      {detail ? (
        <View className="mt-2">
          <ScrollView
            nestedScrollEnabled
            style={{ maxHeight: 192 }}
            className="rounded-xl border-[0.5px] border-ink-10 bg-inset"
            contentContainerClassName="px-3 py-2"
          >
            <Text selectable className="font-mono text-[14px] leading-[21px]">
              {detail}
            </Text>
          </ScrollView>
        </View>
      ) : null}
      {warning ? <Text className="mt-2 text-[14px] leading-[20px] text-red">{warning}</Text> : null}
      {error ? <Text className="mt-2 text-[14px] leading-[20px] text-red">{error}</Text> : null}
      <View className="mt-3 flex-row flex-wrap gap-2">
        <Button
          variant="primary"
          loading={sending === "allow"}
          disabled={sending !== null}
          onPress={() => void respond("allow")}
        >
          Allow once
        </Button>
        <Button
          variant="tonal"
          loading={sending === "allow-session"}
          disabled={sending !== null}
          onPress={() => void respond("allow-session")}
        >
          Allow for this chat
        </Button>
        {rules.length ? (
          <Button variant="tonal" disabled={sending !== null} onPress={() => void always()}>
            Always allow
          </Button>
        ) : null}
        <Button
          variant="ghost"
          loading={sending === "deny"}
          disabled={sending !== null}
          onPress={() => void respond("deny")}
        >
          Deny
        </Button>
      </View>
      {rules.length ? (
        <Text className="mt-2 text-[13px] leading-[18px] text-ink-60">
          Always allow covers{" "}
          <Text className="font-mono text-[13px] leading-[18px] text-ink">{rules.join(", ")}</Text>
        </Text>
      ) : null}
    </Animated.View>
  );
}

function TurnErrorLine({ item, cron }: { item: Item<"turnError">; cron: string | undefined }) {
  const text = turnErrorText(item, cron);
  if (item.status === "interrupted") {
    return <Text className="py-1 text-center text-[13px] leading-[18px] text-ink-40">{text}</Text>;
  }
  return (
    <Text className="mx-auto max-w-[85%] py-1 text-center text-[14px] leading-[20px] text-red">
      {text}
    </Text>
  );
}

function NoticeLine({ item }: { item: Item<"notice"> }) {
  return (
    <Text
      className={cx(
        "mx-auto max-w-[85%] py-1 text-center text-[13px] leading-[18px]",
        item.level === "error" ? "text-red" : "text-ink-40",
      )}
    >
      {item.text}
    </Text>
  );
}

/** "Cron · name" above a cron run's report (its instruction and work stay out of the chat). */
function CronCaption({ name }: { name: string }) {
  const colors = useColors();
  return (
    <View className="flex-row items-center gap-1 px-1">
      <Icon icon={Clock} size={12} color={colors.ink40} />
      <Text className="text-[13px] text-ink-40">Cron · {name}</Text>
    </View>
  );
}
