import type { Bot, Group } from "@open-bot/contracts";
import { Menu as MenuIcon, PanelRight, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { GroupAvatar, PHASE_BLOB } from "../../components/GroupAvatar.tsx";
import { LiveText } from "../../components/LiveText.tsx";
import { cx, ICON, IconButton, shortcut } from "../../components/ui.tsx";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { groupStatus, groupTitle, presenceText } from "@open-bot/client/state/groups";
import type { ThreadView } from "@open-bot/client/state/threadReducer";
import { usePhraseStep } from "@open-bot/client/state/phrases";
import { useThreadViews } from "@open-bot/client/state/threads";
import { toast } from "@open-bot/client/state/toast";
import { buildGroupBlocks, type GroupBlock } from "@open-bot/client/state/transcript";
import { isBoolean, readJson, writeJson } from "@open-bot/client/lib/storage";
import { openGroupSettings, setDrawerOpen, toggleDetails, useUi } from "../../state/ui.ts";
import { BlockView } from "../chat/ChatItems.tsx";
import { ChatScroller, useChatStream, useMarkSeen } from "../chat/ChatScroller.tsx";
import { Composer, type ComposerHandle } from "../chat/Composer.tsx";
import { nameColor } from "../chat/Mention.tsx";

/** A chat with several bots: every bot reads each message. */
export function GroupChat({ group }: { group: Group }) {
  const view = useThreadViews((s) => s[group.id]);
  const streamError = useChatStream(group.id);
  useMarkSeen(group.id, group.lastSeq);
  return (
    <div className="relative flex h-full min-w-0 flex-col bg-panel">
      <Header group={group} />
      <Transcript group={group} view={view} streamError={streamError} />
    </div>
  );
}

function Header({ group }: { group: Group }) {
  const detailsOpen = useUi((s) => s.detailsOpen);
  const title = useActivity((s) => groupTitle(group, s.bots));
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
          <GroupAvatar group={group} size={24} />
          <span className="truncate text-[15px] leading-[22px] font-medium">{title}</span>
        </button>
      </div>
      <div className="flex-1" />
      {detailsOpen ? null : (
        <IconButton label="Show details" shortcut={shortcut(".")} round onClick={toggleDetails}>
          <PanelRight className={ICON} />
        </IconButton>
      )}
    </header>
  );
}

const NOBODY: ReadonlyArray<GroupBlock> = [];

function Transcript({
  group,
  view,
  streamError,
}: {
  group: Group;
  view: ThreadView | undefined;
  streamError: string | null;
}) {
  const bots = useActivity((s) => s.bots);
  const title = groupTitle(group, bots);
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
  const composer = useRef<ComposerHandle>(null);
  const empty = view?.synchronized === true && blocks.length === 0 && !running;

  return (
    <ChatScroller
      chatId={group.id}
      view={view}
      replies={
        blocks.filter((b) => b.block.type === "item" && b.block.item.type === "assistant").length
      }
      streamError={streamError}
      empty={empty ? <EmptyGroup group={group} members={members} /> : null}
      status={<Presence group={group} />}
      composerRef={composer}
      composer={
        <>
          <UsageNote />
          <Composer
            key={group.id}
            threadId={group.id}
            botId={group.id}
            running={running}
            botName={title}
            mentions={{ group, members, others }}
            ref={composer}
          />
        </>
      }
    >
      {blocks.map((b, i) => (
        <Entry
          key={b.block.id}
          entry={b}
          prev={blocks[i - 1]}
          bot={b.from ? bots[b.from] : undefined}
          bots={all}
          groupId={group.id}
          waiting={waiting}
        />
      ))}
    </ChatScroller>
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
  const { block, from, first, last } = entry;
  if (from === null) {
    const mine = block.type === "item" && block.item.type === "user";
    const follows = mine && prev?.block.type === "item" && prev.block.item.type === "user";
    return (
      <div className={cx(prev && (follows ? "mt-1" : "mt-4"))}>
        <BlockView
          block={block}
          threadId={groupId}
          bot={undefined}
          bots={bots}
          waiting={false}
          queued={false}
        />
      </div>
    );
  }
  const name = bot?.name ?? "Former member";
  return (
    <div className={cx("flex items-end gap-2", first ? "mt-4" : "mt-1")}>
      {last ? (
        <button
          type="button"
          disabled={!bot}
          onClick={() => bot && void openBot(bot.id).catch((e: unknown) => toast(errorText(e)))}
          title={bot ? `Open ${name}'s chat` : undefined}
          className="avatar-host mb-2 shrink-0 rounded-full"
        >
          {bot ? (
            <BlobAvatar avatar={bot.avatar} size={22} state="idle" seed={bot.id} label={name} />
          ) : (
            <span className="block size-[22px] rounded-full bg-field" />
          )}
        </button>
      ) : (
        <span className="w-[22px] shrink-0" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        {first ? (
          <div
            className="mb-1 truncate pl-3 text-[13px] leading-[18px]"
            style={{ color: nameColor(bot?.avatar) }}
          >
            {name}
          </div>
        ) : null}
        <BlockView
          block={block}
          threadId={groupId}
          bot={bot}
          bots={bots}
          waiting={waiting}
          queued={false}
        />
      </div>
    </div>
  );
}

/** "Alice is reading…", "Alice and Bob are working…", with the avatars of whoever's at it. */
function Presence({ group }: { group: Group }) {
  const bots = useActivity((s) => s.bots);
  const step = usePhraseStep(group.turns.length ? 0 : null);
  const text = presenceText(group.turns, bots, step);
  if (!text) return null;
  const only = group.turns.every((t) => t.phase === "reading");
  return (
    <div className="mt-4 flex items-center gap-2" aria-live="polite">
      <span className="flex shrink-0">
        {group.turns.map((t, i) => {
          const bot = bots[t.botId];
          return bot ? (
            <BlobAvatar
              key={t.botId}
              avatar={bot.avatar}
              size={22}
              state={PHASE_BLOB[t.phase]}
              seed={bot.id}
              {...(i > 0 ? { className: "-ml-1.5" } : {})}
            />
          ) : null;
        })}
      </span>
      <LiveText
        text={text}
        plain={presenceText(group.turns, bots)}
        // Reading often ends in silence: not for a blink.
        delayed={only}
        still={group.turns.every((t) => t.phase === "waiting")}
      />
    </div>
  );
}

function EmptyGroup({ group, members }: { group: Group; members: ReadonlyArray<Bot> }) {
  const title = useActivity((s) => groupTitle(group, s.bots));
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 py-10 text-center">
      <GroupAvatar group={group} size={96} />
      <div className="mt-3 max-w-full truncate text-[18px] leading-[26px] font-semibold">
        {title}
      </div>
      {group.description ? (
        <p className="max-w-[420px] text-[14px] leading-[20px] text-ink-60">{group.description}</p>
      ) : null}
      <div className="mt-3 flex max-w-[460px] flex-wrap justify-center gap-1.5">
        {members.map((bot) => (
          <span
            key={bot.id}
            className="flex h-7 max-w-[180px] items-center gap-1.5 rounded-full bg-field pr-2.5 pl-1.5 text-[14px]"
          >
            <BlobAvatar avatar={bot.avatar} size={18} state="still" seed={bot.id} />
            <span className="truncate">{bot.name}</span>
          </span>
        ))}
      </div>
      <p className="mt-3 text-[14px] leading-[20px] text-ink-40">
        {members.length === 0 ? (
          <button
            type="button"
            className="text-link hover:underline"
            onClick={() => openGroupSettings(group.id)}
          >
            Add a bot to start
          </button>
        ) : members.length > 1 ? (
          "Everyone reads what you write. Mention a bot with @ to ask just that one."
        ) : (
          "Mention a bot with @ to bring it into the conversation."
        )}
      </p>
    </div>
  );
}

const NOTE_KEY = "open-bot.groupUsageNoteSeen";

/** One-time notice over the composer. */
function UsageNote() {
  const [seen, setSeen] = useState(() => readJson(NOTE_KEY, false, isBoolean));
  if (seen) return null;
  return (
    <div className="shrink-0 px-4 pb-2 max-sm:px-3">
      <div
        role="status"
        className="mx-auto flex max-w-[760px] items-center gap-2 rounded-xl bg-card py-1.5 pr-1.5 pl-3.5 text-[14px] leading-[20px] text-ink-60"
      >
        <span className="min-w-0 flex-1">
          Group chats use more of your usage: every bot reads each message.
        </span>
        <IconButton
          label="Dismiss"
          onClick={() => {
            setSeen(true);
            writeJson(NOTE_KEY, true);
          }}
        >
          <X className="size-3.5" />
        </IconButton>
      </div>
    </div>
  );
}
