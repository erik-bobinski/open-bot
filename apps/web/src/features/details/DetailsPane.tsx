import type { Bot, Thread } from "@open-bot/contracts";
import { ChevronRight, Monitor, PanelRight, Settings, X } from "lucide-react";
import { useEffect, useState } from "react";

import { BlobAvatar, blobStateFor } from "../../components/BlobAvatar.tsx";
import { cx, ICON, IconButton, PANE_CARD, SectionLabel, Tabs } from "../../components/ui.tsx";
import { useActivity } from "@open-bot/client/state/activity";
import { useGroups } from "@open-bot/client/state/groups";
import { useThreadViews } from "@open-bot/client/state/threads";
import { useBotModelSummary } from "@open-bot/client/state/providers";
import { computerActive } from "@open-bot/client/state/transcript";
import {
  openBotPage,
  setDetailsOpen,
  setDetailsTab,
  useUi,
  type DetailsTab,
} from "../../state/ui.ts";
import { buttonsOnTop } from "../../platform.ts";
import { GroupDetails } from "../groups/GroupDetails.tsx";
import { CronsSection } from "./CronsSection.tsx";
import { LibraryTab } from "./LibraryTab.tsx";
import { ScreenThumb } from "./ScreenThumb.tsx";
import { desktopFor, setComputerTarget } from "@open-bot/client/state/computer";

/**
 * Right column: the bot up top, then Activity (about, crons,
 * computer) and Library (every file in its chats). The gear opens the bot's page.
 */
export function DetailsPane({
  threadId,
  visible,
}: {
  threadId: string;
  /** Rendered as a full-screen sheet (phones). */
  sheet?: boolean;
  visible: boolean;
}) {
  const group = useGroups((s) => s.groups[threadId]);
  const thread = useActivity((s) => s.threads[threadId]);
  const bot = useActivity((s) => (thread ? s.bots[thread.botId] : undefined));
  const tab = useUi((s) => s.detailsTab);
  const computerOpen = useUi((s) => s.computerOpen);
  const view = useThreadViews((s) => s[threadId]);
  const active = computerActive(view);

  if (group) return <GroupDetails group={group} visible={visible} />;
  if (!thread || !bot) return <aside className="h-full bg-panel" />;

  return (
    <aside aria-label={`${bot.name} details`} className="flex h-full min-h-0 flex-col bg-panel">
      <div className="app-drag flex h-[60px] shrink-0 items-center gap-1.5 pr-[calc(0.75rem+var(--beside))] pl-3 max-md:pl-lights">
        <IconButton label="Bot settings" round onClick={() => openBotPage(bot.id)}>
          <Settings className={ICON} />
        </IconButton>
        <div className="flex-1" />
        <IconButton label="Close details" round onClick={() => setDetailsOpen(false)}>
          {/* Not an ✕ right beside the window's own. */}
          {buttonsOnTop() ? <PanelRight className={ICON} /> : <X className={ICON} />}
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-6 px-4 pb-6">
          <Profile bot={bot} thread={thread} />
          {tab === "library" ? (
            <LibraryTab id={bot.id} name={bot.name} visible={visible} />
          ) : (
            <>
              <About bot={bot} />
              <CronsSection bot={bot} thread={thread} />
              <ComputerSection bot={bot} visible={visible && !computerOpen} active={active} />
            </>
          )}
        </div>
      </div>
    </aside>
  );
}

function Profile({ bot, thread }: { bot: Bot; thread: Thread }) {
  const modelLabel = useBotModelSummary(bot);
  const tab = useUi((s) => s.detailsTab);
  return (
    <div className="flex flex-col items-center gap-1 pt-1 text-center">
      <button
        type="button"
        title={`${bot.name}'s page`}
        onClick={() => openBotPage(bot.id)}
        className="avatar-host rounded-full"
      >
        <BlobAvatar
          avatar={bot.avatar}
          size={64}
          state={blobStateFor(thread.status)}
          seed={bot.id}
        />
      </button>
      <div className="mt-2 max-w-full truncate text-[18px] leading-[26px] font-medium">
        {bot.name}
      </div>
      <div className="max-w-full truncate text-[14px] leading-[20px] text-ink-60">{modelLabel}</div>
      <Tabs
        size="sm"
        className="mt-3 rounded-full p-0.5"
        value={tab}
        onChange={setDetailsTab}
        options={[
          ["activity", "Activity"],
          ["library", "Library"],
        ]}
      />
    </div>
  );
}

/** The bot's instructions, folded to a few lines. */
function About({ bot }: { bot: Bot }) {
  const [open, setOpen] = useState(false);
  const text = bot.instructions.trim();
  const long = text.length > 220 || text.split("\n").length > 4;
  return (
    <section aria-label="About">
      <SectionLabel>About</SectionLabel>
      <div className={cx(PANE_CARD, "flex flex-col gap-2 px-3 py-2.5")}>
        {text ? (
          <p
            className={cx(
              "text-[14px] leading-[20px] whitespace-pre-wrap",
              !open && long && "line-clamp-4",
            )}
          >
            {text}
          </p>
        ) : (
          <button
            type="button"
            onClick={() => openBotPage(bot.id)}
            className="text-left text-[14px] leading-[20px] text-ink-60 hover:text-ink"
          >
            No instructions yet. Tell {bot.name} what it's for in its settings.
          </button>
        )}
        <div className="truncate font-mono text-[13px] leading-[18px] text-ink-40">{bot.cwd}</div>
        {long ? (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            className="mx-auto rounded-md px-2 text-[15px] leading-[22px] text-ink-60 hover:text-ink"
          >
            {open ? "Show less" : "Show more"}
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** Computer card: "Bot's computer · Awake" with a live thumbnail. */
function ComputerSection({
  bot,
  visible,
  active,
}: {
  bot: Bot;
  visible: boolean;
  active: boolean;
}) {
  useEffect(() => {
    if (!useUi.getState().computerOpen) setComputerTarget(desktopFor(bot));
  }, [bot]);
  return (
    <section aria-label="Computer">
      <SectionLabel>Computer</SectionLabel>
      {bot.computerUse ? (
        <div className="flex flex-col gap-2">
          <ScreenThumb botName={bot.name} visible={visible} active={active} />
          <div className="px-3 text-[13px] leading-[18px] text-ink-60">
            {bot.computerDesktop === "own" ? `${bot.name}'s own desktop` : "Your desktop"}
            {active ? " · in use now" : ""}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => openBotPage(bot.id)}
          className={cx(
            PANE_CARD,
            "flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-elevated-hover",
          )}
        >
          <Monitor className={cx(ICON, "text-ink-40")} />
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] leading-[20px]">{bot.name}'s computer</span>
            <span className="block text-[13px] leading-[18px] text-ink-40">
              Off · turn it on in settings
            </span>
          </span>
          <ChevronRight className="size-4 text-ink-40" />
        </button>
      )}
    </section>
  );
}

export type { DetailsTab };
