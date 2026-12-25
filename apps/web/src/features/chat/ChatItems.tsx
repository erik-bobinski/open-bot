import {
  type AvatarColor,
  mentionParts,
  type ApprovalDecision,
  type Bot,
  type ToolKind,
} from "@open-bot/contracts";
import {
  Ban,
  Bot as BotIcon,
  Brain,
  Check,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  Globe,
  KeyRound,
  MessageSquare,
  Monitor,
  Pause,
  Plug,
  Reply,
  SquareTerminal,
  UsersRound,
  Wrench,
  X,
} from "lucide-react";
import { Fragment, memo, useState, type ComponentType, type ReactNode } from "react";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { GroupAvatar } from "../../components/GroupAvatar.tsx";
import { Button, cx, ICON, Spinner, stampTime } from "../../components/ui.tsx";
import { BUBBLE_COLORS } from "@open-bot/client/avatar";
import { call } from "@open-bot/client/rpc/gateway";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity, useOtherBots } from "@open-bot/client/state/activity";
import { addPermissionRules } from "@open-bot/client/state/gatewaySettings";
import { replyTo } from "@open-bot/client/state/citations";
import { toast } from "@open-bot/client/state/toast";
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
import { groupTitle, useGroups } from "@open-bot/client/state/groups";
import { openComputerFor, openNewGroup, openThread } from "../../state/ui.ts";
import { CardView } from "./CardView.tsx";
import { SentCitations } from "./Citations.tsx";
import { SecretCard } from "./SecretCard.tsx";
import { ReactButton, ReactionChips } from "./Reactions.tsx";
import { MessageAttachments } from "./MessageAttachments.tsx";
import { Markdown } from "./Markdown.tsx";
import { Mention } from "./Mention.tsx";

type Item<T extends ChatItem["type"]> = Extract<ChatItem, { type: T }>;

export const toolIcon: Record<ToolKind, ComponentType<{ className?: string }>> = {
  command: SquareTerminal,
  file: FileText,
  mcp: Plug,
  web: Globe,
  agent: BotIcon,
  other: Wrench,
};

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
  const name = bot?.name ?? "A bot";
  switch (block.type) {
    case "cron":
      return (
        <span className="flex items-center gap-1 px-1 text-[13px] text-ink-40">
          <Clock className="size-3" aria-hidden /> Cron · {block.name}
        </span>
      );
    case "time":
      return (
        <div className="py-2 text-center text-[13px] leading-[18px] text-ink-60">
          {stampTime(block.at)}
        </div>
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
            <FromBotBubble item={block.item} from={block.item.fromBot} queued={queued} />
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
          return <ApprovalCard item={block.item} threadId={threadId} botName={name} />;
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
  return <div className="py-1 text-center text-[13px] leading-[18px] text-ink-60">{children}</div>;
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
  const bubble = color ? BUBBLE_COLORS[color] : null;
  return (
    <div className="flex justify-end">
      <div className="flex max-w-[85%] min-w-0 flex-col items-end gap-1.5 sm:max-w-[75%]">
        {item.cron ? (
          <span className="flex items-center gap-1 px-1 text-[13px] text-ink-40">
            <Clock className="size-3" aria-hidden /> Cron · {item.cron.name}
          </span>
        ) : null}
        {item.attachments?.length ? (
          <div className="flex w-[min(320px,100%)] min-w-0 flex-col gap-1.5">
            <MessageAttachments files={item.attachments} threadId={threadId} />
          </div>
        ) : null}
        {item.citations?.length ? <SentCitations citations={item.citations} /> : null}
        {item.text ? (
          <div
            data-item={item.id}
            className="max-w-full rounded-[20px] bg-bubble-user px-3.5 py-2 text-[16px] leading-6 break-words whitespace-pre-wrap text-bubble-user-fg"
            style={bubble ? { background: bubble.background, color: bubble.text } : undefined}
          >
            {bots
              ? mentionParts(item.text, bots).map((part, i) =>
                  part.type === "mention" ? (
                    <Mention key={i} id={part.id} text={part.text} />
                  ) : (
                    part.text
                  ),
                )
              : item.text}
          </div>
        ) : null}
        <ReactionChips threadId={threadId} itemId={item.id} yours />
        {queued ? <span className="px-1 text-[13px] text-ink-60">Queued</span> : null}
      </div>
    </div>
  );
}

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
  from,
  queued,
}: {
  item: Item<"user">;
  from: { readonly id: string; readonly name: string };
  queued: boolean;
}) {
  const sender = useBotById(from.id);
  const name = sender?.name ?? from.name;
  return (
    <div className="flex items-start gap-2">
      {sender ? (
        <button
          type="button"
          onClick={() => void openBot(sender.id)}
          title={`Open ${name}'s chat`}
          className="mt-5 shrink-0 rounded-full"
        >
          <BlobAvatar
            avatar={sender.avatar}
            size={24}
            state="still"
            seed={sender.id}
            label={name}
          />
        </button>
      ) : (
        <BotIcon className="mt-6 size-5 shrink-0 text-ink-40" aria-hidden />
      )}
      <div className="flex max-w-[85%] min-w-0 flex-col items-start gap-1 sm:max-w-[75%]">
        <span className="px-1 text-[13px] leading-[18px] text-ink-40">From {name}</span>
        <div
          data-item={item.id}
          className="max-w-full rounded-[20px] bg-card px-3.5 py-2 text-[16px] leading-6 break-words whitespace-pre-wrap"
        >
          {item.text}
        </div>
        {queued ? <span className="px-1 text-[13px] text-ink-60">Queued</span> : null}
      </div>
    </div>
  );
}

/**
 * "Asked Research · what's the status of…" in the asking bot's chat: the bot opens its chat; the
 * rest shows the answer.
 */
function AskRow({ block, bot }: { block: Extract<Block, { type: "ask" }>; bot: Bot | undefined }) {
  const canGroup = useGroups((s) => s.ready);
  const [open, setOpen] = useState(false);
  const target = useBotByName(block.botName);
  const named = useOtherBots(target?.id);
  const name = target?.name ?? block.botName;
  const question = firstLine(block.question);
  return (
    <div className="flex max-w-[85%] min-w-0 flex-col items-start sm:max-w-[75%]">
      <div className="flex max-w-full min-w-0 items-center gap-1 px-1 text-[13.5px] leading-[20px] text-ink-60">
        <button
          type="button"
          disabled={!target}
          onClick={() => target && void openBot(target.id)}
          title={target ? `Open ${name}'s chat` : undefined}
          className="flex shrink-0 items-center gap-1.5 rounded-md transition-colors duration-100 enabled:hover:text-ink"
        >
          {target ? (
            <BlobAvatar avatar={target.avatar} size={16} state="still" seed={target.id} />
          ) : (
            <BotIcon className="size-3.5 [stroke-width:1.5]" aria-hidden />
          )}
          Asked {name}
        </button>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          title={block.question}
          className="flex min-w-0 items-center gap-1 rounded-md text-ink-40 transition-colors duration-100 hover:text-ink-60"
        >
          {question ? <span className="min-w-0 truncate">· {question}</span> : null}
          {block.status === "running" ? (
            <Spinner className="ml-0.5 size-3" />
          ) : block.status === "failed" ? (
            <X aria-label="No answer" className="size-3.5 shrink-0 text-red" />
          ) : (
            <ChevronRight
              className={cx(
                "size-3.5 shrink-0 transition-transform duration-150",
                open && "rotate-90",
              )}
            />
          )}
        </button>
      </div>
      {open ? (
        <div className="mt-1 mb-1 ml-1 flex w-full animate-fade-in flex-col gap-2 pl-3 text-[14px] leading-[20px] text-ink-60 shadow-[inset_1px_0_0_var(--ink-10)]">
          {block.question.includes("\n") ? (
            <p className="break-words whitespace-pre-wrap text-ink-40">{block.question}</p>
          ) : null}
          {block.reply ? (
            <Markdown text={block.reply} bots={named} />
          ) : (
            <span className="text-ink-40">Waiting for {name}…</span>
          )}
          {target ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="tonal" onClick={() => void openBot(target.id)}>
                Open {name}'s chat
              </Button>
              {canGroup && bot && block.status === "done" ? (
                <Button
                  size="sm"
                  variant="tonal"
                  onClick={() =>
                    openNewGroup(
                      [bot.id, target.id],
                      `Picking up from here: ${bot.name} asked ${name} “${question}” and ${name} answered “${firstLine(block.reply ?? "")}”\n\n`,
                    )
                  }
                >
                  Continue as group chat
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** "Created group chat · Trip": opens it, while it exists. */
function GroupToolRow({ block }: { block: Extract<Block, { type: "group" }> }) {
  const group = useGroups((s) => s.groups[block.groupId]);
  const title = useActivity((s) => (group ? groupTitle(group, s.bots) : block.name));
  return (
    <button
      type="button"
      disabled={!group}
      onClick={() => openThread(block.groupId)}
      title={group ? "Open the group chat" : "This group chat was deleted"}
      className="avatar-host flex max-w-[85%] items-center gap-2.5 rounded-2xl bg-card py-1.5 pr-3 pl-2 text-left transition-colors enabled:hover:bg-elevated-hover disabled:opacity-60 sm:max-w-[75%]"
    >
      {group ? (
        <GroupAvatar group={group} size={28} />
      ) : (
        <UsersRound className="mx-1.5 size-4 text-ink-40 [stroke-width:1.5]" aria-hidden />
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] leading-[18px] text-ink-60">{block.action}</span>
        <span className="block truncate text-[15px] leading-[20px]">{title}</span>
      </span>
      {group ? <ChevronRight className="size-4 shrink-0 text-ink-40" aria-hidden /> : null}
    </button>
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
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard
      ?.writeText(item.text)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      })
      .catch(() => {});
  };
  const reply = () => replyTo(threadId, item.id, item.text);
  if (!item.text.trim()) return null;
  return (
    <div
      className="group/msg flex items-end gap-1 max-md:flex-wrap"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key === "c") copy();
        if (e.key === "e")
          e.currentTarget.querySelector<HTMLElement>("[aria-haspopup=menu]")?.click();
        if (e.key !== "r") return;
        e.preventDefault(); // or the letter lands in the message box it moves to
        reply();
      }}
    >
      <div className="flex max-w-[85%] min-w-0 flex-col items-start sm:max-w-[75%]">
        <div
          data-item={item.id}
          // Selecting text in here offers "Cite" (Citations.tsx); finished replies only.
          {...(item.streaming ? {} : { "data-cite-item": item.id })}
          className="max-w-full min-w-0 rounded-[20px] bg-bubble-bot px-3.5 py-2 text-[16px] leading-6"
        >
          <Markdown text={item.text} bots={named} />
        </div>
        <ReactionChips threadId={threadId} itemId={item.id} yours={false} />
      </div>
      {item.streaming ? null : (
        // On a phone-size screen they come up under the message you tap.
        <div className="mb-1 flex shrink-0 max-md:hidden max-md:group-focus-within/msg:flex max-md:basis-full">
          <ReactButton threadId={threadId} itemId={item.id} className={MESSAGE_ACTION} />
          <button
            type="button"
            onClick={reply}
            aria-label="Reply"
            title="Reply (R)"
            tabIndex={-1}
            className={MESSAGE_ACTION}
          >
            <Reply className="size-4" />
          </button>
          <button
            type="button"
            onClick={copy}
            aria-label={copied ? "Copied" : "Copy message"}
            title={copied ? "Copied" : "Copy (C)"}
            tabIndex={-1}
            className={MESSAGE_ACTION}
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </button>
        </div>
      )}
    </div>
  );
}

/** The buttons beside a bot's message, there while the pointer or the keyboard is on it. */
const MESSAGE_ACTION =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-40 opacity-0 transition-opacity duration-100 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100 hover:bg-hover hover:text-ink focus-visible:opacity-100";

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
  const [open, setOpen] = useState(false);
  const n = steps.length;
  const failed = steps.filter(
    (s) => s.type === "tool" && s.status === "failed" && !s.denied,
  ).length;
  return (
    <div className="flex flex-col items-start">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="-ml-1 inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[14px] text-ink-40 transition-colors duration-100 hover:bg-hover hover:text-ink-60"
      >
        <ChevronRight
          className={cx("size-3.5 transition-transform duration-150", open && "rotate-90")}
        />
        {open ? "Hide activity" : `Show activity (${n} ${n === 1 ? "step" : "steps"})`}
        {failed > 0 && !open ? <span className="text-red">· {failed} failed</span> : null}
        {live && !open ? (
          waiting ? (
            <Pause aria-label="Paused" className="ml-1 size-3" />
          ) : (
            <Spinner className="ml-1 size-3" />
          )
        ) : null}
      </button>
      {open ? (
        <ol className="mt-1 mb-1 ml-1 flex w-full max-w-[85%] animate-fade-in flex-col gap-0.5 pl-3 shadow-[inset_1px_0_0_var(--ink-10)] sm:max-w-[75%]">
          {steps.map((step) => (
            <li key={step.id}>
              {step.type === "tool" ? (
                <StepTool item={step} paused={waiting && live} />
              ) : (
                <StepThought item={step} />
              )}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function StepTool({ item, paused }: { item: Item<"tool">; paused: boolean }) {
  const [open, setOpen] = useState(false);
  const Icon = isComputerTool(item) ? Monitor : toolIcon[item.kind];
  const hasOutput = item.output !== null && item.output.trim().length > 0;
  const expandable = hasOutput || item.input.length > 60;
  return (
    <div>
      <button
        type="button"
        onClick={() => expandable && setOpen((o) => !o)}
        aria-expanded={expandable ? open : undefined}
        className={cx(
          "flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left",
          expandable && "transition-colors duration-100 hover:bg-hover",
        )}
      >
        <Icon className="size-3.5 shrink-0 text-ink-40 [stroke-width:1.5]" />
        <span className="shrink-0 text-[14px] text-ink">{friendlyToolTitle(item.title)}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink-40">
          {item.input}
        </span>
        {item.denied ? (
          <Ban aria-label="Denied" className="size-3.5 shrink-0 text-ink-60" />
        ) : item.status === "running" ? (
          paused ? (
            <Pause aria-label="Paused" className="size-3" />
          ) : (
            <Spinner className="size-3" />
          )
        ) : item.status === "completed" ? (
          <Check className="size-3.5 shrink-0 text-green" />
        ) : (
          <X className="size-3.5 shrink-0 text-red" />
        )}
      </button>
      {open ? (
        <div className="mx-2 mt-1 mb-1.5 flex flex-col gap-1">
          {item.input ? (
            <pre className="max-h-40 overflow-auto rounded-lg bg-inset px-2.5 py-1.5 font-mono text-[13px] leading-[1.5] break-words whitespace-pre-wrap text-ink-60 shadow-[inset_0_0_0_0.5px_var(--ink-10)]">
              {item.input}
            </pre>
          ) : null}
          {hasOutput ? (
            <pre className="max-h-72 overflow-auto rounded-lg bg-inset px-2.5 py-1.5 font-mono text-[13px] leading-[1.5] break-words whitespace-pre-wrap text-ink-60 shadow-[inset_0_0_0_0.5px_var(--ink-10)]">
              {item.output}
            </pre>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A thought (reasoning) or a note (text the bot wrote along the way, not its final reply). */
function StepThought({ item }: { item: Item<"reasoning" | "assistant"> }) {
  const [open, setOpen] = useState(false);
  const first =
    item.text
      .trim()
      .split("\n")[0]
      ?.replace(/^\*\*|\*\*$/g, "") ?? "";
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors duration-100 hover:bg-hover"
      >
        {item.type === "assistant" ? (
          <MessageSquare className="size-3.5 shrink-0 text-ink-40 [stroke-width:1.5]" />
        ) : (
          <Brain className="size-3.5 shrink-0 text-ink-40 [stroke-width:1.5]" />
        )}
        <span className="shrink-0 text-[14px] text-ink">
          {item.type === "assistant" ? "Note" : "Thought"}
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-ink-40">{first}</span>
      </button>
      {open ? (
        <div className="mx-2 mt-1 mb-1.5 text-[14px] leading-[20px] text-ink-60">
          <Markdown text={item.text} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * "Remembered · prefers pnpm" — a bot quietly noting something for next time. Also "Used vault
 * item · GitHub", whenever a bot takes something from the vault.
 */
function MemoryLine({ action, text }: { action: string; text: string }) {
  const Icon = action === "Used vault item" ? KeyRound : Brain;
  return (
    <div
      className="flex max-w-[75%] items-center gap-1.5 px-1 text-[13.5px] leading-[20px] text-ink-60"
      title={text ? `${action}: ${text}` : action}
    >
      <Icon className="size-3.5 shrink-0 [stroke-width:1.5]" aria-hidden />
      <span className="shrink-0">{action}</span>
      {text ? <span className="min-w-0 truncate text-ink-40">· {text}</span> : null}
    </div>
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
  return (
    <div className="flex w-fit max-w-full items-center gap-2.5 rounded-2xl bg-card py-1.5 pr-1.5 pl-3">
      <Monitor
        className={cx(ICON, status === "running" ? "text-purple" : "text-ink-60")}
        aria-hidden
      />
      <span className="text-[15px]">
        Computer
        <span className="text-ink-60">
          {" · "}
          {status === "running" ? "Working" : status === "failed" ? "Stopped" : "Done"}
        </span>
      </span>
      <Button
        size="sm"
        variant="tonal"
        disabled={!bot}
        title={`${count} computer ${count === 1 ? "action" : "actions"}`}
        onClick={() => bot && openComputerFor(bot)}
      >
        Open computer
      </Button>
    </div>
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
  const [sending, setSending] = useState<ApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { sentence, detail, warning } = approvalPresentation(item, botName);
  const rules = item.rules ?? [];

  const respond = async (decision: ApprovalDecision) => {
    setSending(decision);
    setError(null);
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
    const info = item.rule
      ? {
          label: decisionInfo[item.decision].denied
            ? "Denied by your rule"
            : "Allowed by your rule",
          denied: decisionInfo[item.decision].denied,
        }
      : decisionInfo[item.decision];
    return (
      <div className="flex max-w-[85%] min-w-0 items-center gap-1.5 px-1 text-[14px] leading-[20px] text-ink-40 sm:max-w-[75%]">
        {info.denied ? (
          <Ban className="size-3.5 shrink-0 [stroke-width:1.5]" />
        ) : (
          <Check className="size-3.5 shrink-0" />
        )}
        <span className="shrink-0 text-ink-60">{info.label}</span>
        <span className="min-w-0 truncate">
          · <code>{detail || sentence}</code>
        </span>
      </div>
    );
  }

  return (
    <section
      aria-label="Permission required"
      className="w-full animate-rise-in rounded-2xl bg-card p-3 sm:max-w-[75%]"
    >
      <div className="text-[15px] leading-[22px] font-semibold">{sentence}</div>
      {detail ? (
        <pre className="mt-2 max-h-48 overflow-auto rounded-xl bg-inset px-3 py-2 font-mono text-[13.5px] leading-[1.5] break-words whitespace-pre-wrap text-ink shadow-[inset_0_0_0_0.5px_var(--ink-10)]">
          {detail}
        </pre>
      ) : null}
      {warning ? <p className="mt-2 text-[14px] leading-[20px] text-red">{warning}</p> : null}
      {error ? <p className="mt-2 text-[14px] leading-[20px] text-red">{error}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="primary"
          loading={sending === "allow"}
          disabled={sending !== null}
          onClick={() => respond("allow")}
        >
          Allow once
        </Button>
        <Button
          variant="tonal"
          loading={sending === "allow-session"}
          disabled={sending !== null}
          onClick={() => respond("allow-session")}
        >
          Allow for this chat
        </Button>
        {rules.length ? (
          <Button variant="tonal" disabled={sending !== null} onClick={() => void always()}>
            Always allow
          </Button>
        ) : null}
        <Button
          variant="ghost"
          loading={sending === "deny"}
          disabled={sending !== null}
          onClick={() => respond("deny")}
        >
          Deny
        </Button>
      </div>
      {rules.length ? (
        <p className="mt-2 text-[13px] leading-[18px] break-words text-ink-60">
          Always allow covers{" "}
          {rules.map((rule, i) => (
            <Fragment key={rule}>
              {i ? ", " : null}
              <code className="text-ink">{rule}</code>
            </Fragment>
          ))}
        </p>
      ) : null}
    </section>
  );
}

function TurnErrorLine({ item, cron }: { item: Item<"turnError">; cron: string | undefined }) {
  const text = turnErrorText(item, cron);
  if (item.status === "interrupted") {
    return <div className="py-1 text-center text-[13px] leading-[18px] text-ink-40">{text}</div>;
  }
  return (
    <div className="mx-auto max-w-[85%] py-1 text-center text-[14px] leading-[20px] break-words whitespace-pre-wrap text-red">
      {text}
    </div>
  );
}

function NoticeLine({ item }: { item: Item<"notice"> }) {
  return (
    <div
      className={cx(
        "mx-auto max-w-[85%] py-1 text-center text-[13px] leading-[18px] break-words",
        item.level === "error" ? "text-red" : "text-ink-40",
      )}
    >
      {item.text}
    </div>
  );
}
