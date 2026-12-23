import type { Bot, Thread } from "@open-bot/contracts";
import { PanelRight, Menu as MenuIcon, Monitor, UsersRound } from "lucide-react";
import { useMemo, useRef } from "react";

import { BlobAvatar, blobStateFor } from "../../components/BlobAvatar.tsx";
import { LiveText } from "../../components/LiveText.tsx";
import { cx, ICON, IconButton, shortcut, Spinner } from "../../components/ui.tsx";
import { useActivity } from "@open-bot/client/state/activity";
import { useGroups } from "@open-bot/client/state/groups";
import { usePhraseStep } from "@open-bot/client/state/phrases";
import { useThreadViews } from "@open-bot/client/state/threads";
import {
  blockSide,
  buildBlocks,
  computerActive,
  turnStartedAt,
  workingPhrase,
  quietCronTurn,
} from "@open-bot/client/state/transcript";
import { useBotModelSummary } from "@open-bot/client/state/providers";
import { isQueued, type ThreadView } from "@open-bot/client/state/threadReducer";
import {
  openComputerFor,
  openNewGroup,
  setDrawerOpen,
  toggleDetails,
  useUi,
} from "../../state/ui.ts";
import { BlockView } from "./ChatItems.tsx";
import { ChatScroller, useChatStream, useMarkSeen } from "./ChatScroller.tsx";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { GroupChat } from "../groups/GroupChat.tsx";

/** The open chat: a bot's, or a group's (they share the id space). */
export function ChatView({ threadId }: { threadId: string }) {
  const group = useGroups((s) => s.groups[threadId]);
  return group ? (
    <GroupChat key={threadId} group={group} />
  ) : (
    <BotChat key={threadId} threadId={threadId} />
  );
}

function BotChat({ threadId }: { threadId: string }) {
  const thread = useActivity((s) => s.threads[threadId]);
  const bot = useActivity((s) => (thread ? s.bots[thread.botId] : undefined));
  const activityReady = useActivity((s) => s.ready);
  // An id that isn't a bot's chat may be a group's: wait for those too before calling it gone.
  const groupsSettled = useGroups((s) => s.settled);
  const view = useThreadViews((s) => s[threadId]);
  // Nothing to stream until it's known to be a bot's chat.
  const known = thread !== undefined;
  const streamError = useChatStream(known ? threadId : null);
  useMarkSeen(threadId, thread?.lastSeq ?? 0);

  if (!thread || !bot) {
    return (
      <div className="flex h-full flex-col bg-panel">
        <MobileBar />
        <div className="flex flex-1 items-center justify-center text-[14px] text-ink-60">
          {activityReady && groupsSettled ? "This chat no longer exists." : <Spinner />}
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-w-0 flex-col bg-panel">
      <ChatHeader bot={bot} thread={thread} view={view} />
      <Transcript bot={bot} thread={thread} view={view} streamError={streamError} />
    </div>
  );
}

function ChatHeader({
  bot,
  thread,
  view,
}: {
  bot: Bot;
  thread: Thread;
  view: ThreadView | undefined;
}) {
  const detailsOpen = useUi((s) => s.detailsOpen);
  const canGroup = useGroups((s) => s.ready);
  const active = computerActive(view);

  // Header: no rule, the bot as a centered pill (it opens the details), round
  // buttons on the right.
  return (
    <header className="chat-header app-drag @container absolute inset-x-0 top-0 z-10 flex h-[60px] items-center gap-1.5 pr-[calc(0.75rem+var(--beside))] pl-3 max-md:pl-lights">
      <IconButton
        label="Open sidebar"
        round
        className="md:hidden"
        onClick={() => setDrawerOpen(true)}
      >
        <MenuIcon className={ICON} />
      </IconButton>
      {/* In the middle, or of what the window buttons leave when that's tight. */}
      <div className="pointer-events-none absolute inset-x-0 flex justify-center pr-[calc(7rem+var(--beside))] pl-28 max-md:px-14 @min-[760px]:pl-[calc(7rem+var(--beside))]">
        <button
          type="button"
          onClick={toggleDetails}
          aria-expanded={detailsOpen}
          title={`${detailsOpen ? "Hide" : "Show"} details (${shortcut(".")})`}
          className="avatar-host pointer-events-auto flex h-10 min-w-0 items-center gap-2 rounded-full bg-elevated py-2 pr-3.5 pl-2 shadow-inline transition-colors duration-100 hover:bg-elevated-hover"
        >
          <BlobAvatar
            avatar={bot.avatar}
            size={24}
            state={blobStateFor(thread.status)}
            seed={bot.id}
          />
          <span className="truncate text-[15px] leading-[22px] font-medium">{bot.name}</span>
        </button>
      </div>
      <div className="flex-1" />
      {canGroup ? (
        <IconButton label="New group chat" round onClick={() => openNewGroup([bot.id])}>
          <UsersRound className={ICON} />
        </IconButton>
      ) : null}
      <IconButton
        label={active ? `${bot.name} is using the computer` : "Open computer"}
        onClick={() => openComputerFor(bot)}
        round
        className={cx(active && "!text-purple")}
      >
        <Monitor className={ICON} />
      </IconButton>
      {detailsOpen ? null : (
        <IconButton label="Show details" shortcut={shortcut(".")} round onClick={toggleDetails}>
          <PanelRight className={ICON} />
        </IconButton>
      )}
    </header>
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
  const composer = useRef<ComposerHandle>(null);
  const empty = view?.synchronized === true && blocks.length === 0 && !running;

  return (
    <ChatScroller
      chatId={thread.id}
      view={view}
      replies={blocks.filter((b) => b.type === "item" && b.item.type === "assistant").length}
      streamError={streamError}
      empty={empty ? <EmptyChat bot={bot} /> : null}
      // A cron run works quietly: no "Thinking…" unless it needs you.
      status={
        waiting || (running && !quietCronTurn(view)) ? (
          <LiveStatus bot={bot} thread={thread} view={view} />
        ) : null
      }
      composerRef={composer}
      composer={
        <Composer
          key={thread.id}
          threadId={thread.id}
          botId={bot.id}
          running={running}
          botName={bot.name}
          ref={composer}
        />
      }
    >
      {blocks.map((block, i) => {
        const prev = blocks[i - 1];
        const side = blockSide(block);
        const tight = prev !== undefined && side !== "center" && blockSide(prev) === side;
        return (
          <div key={block.id} className={cx(i === 0 ? "" : tight ? "mt-1" : "mt-3")}>
            <BlockView
              block={block}
              threadId={thread.id}
              bot={bot}
              waiting={waiting}
              queued={Boolean(view && block.type === "item" && isQueued(block.item, view))}
            />
          </div>
        );
      })}
    </ChatScroller>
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
  return (
    <div className="mt-3 flex items-center gap-2" aria-live="polite">
      <BlobAvatar
        avatar={bot.avatar}
        size={28}
        state={waiting ? "waiting" : phrase.work === "thinking" ? "thinking" : "working"}
        seed={bot.id}
      />
      <LiveText
        text={waiting ? asking : `${phrase.text}…`}
        plain={waiting ? asking : `${phrase.plain}…`}
        title={phrase.detail}
        delayed={!waiting && phrase.generic}
        still={waiting || phrase.work === "secret"}
      />
    </div>
  );
}

function EmptyChat({ bot }: { bot: Bot }) {
  const summary = useBotModelSummary(bot);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 py-10 text-center">
      <BlobAvatar avatar={bot.avatar} size={96} state="idle" seed={bot.id} />
      <div className="mt-3 max-w-full truncate text-[18px] leading-[26px] font-semibold">
        {bot.name}
      </div>
      <div className="text-[14px] leading-[20px] text-ink-60">{summary}</div>
      <div className="max-w-full truncate font-mono text-[13px] leading-[18px] text-ink-40">
        {bot.cwd}
      </div>
    </div>
  );
}

/** Header strip for narrow screens when there is no chat header. */
export function MobileBar({ title }: { title?: string }) {
  return (
    <div className="pl-lights flex h-11 shrink-0 items-center gap-2 pr-2 md:hidden">
      <IconButton label="Open sidebar" onClick={() => setDrawerOpen(true)}>
        <MenuIcon className={ICON} />
      </IconButton>
      {title ? <span className="text-[15px] font-medium">{title}</span> : null}
    </div>
  );
}
