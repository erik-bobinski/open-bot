import type { Bot } from "@open-bot/contracts";
import { Lock, Menu as MenuIcon, X } from "lucide-react";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { ICON, IconButton, Spinner, Tabs, useEscape } from "../../components/ui.tsx";
import { useActivity } from "@open-bot/client/state/activity";
import { useConnection } from "@open-bot/client/state/connection";
import { useBotModelSummary } from "@open-bot/client/state/providers";
import { duplicateBot, errorText } from "@open-bot/client/state/actions";
import { toast } from "@open-bot/client/state/toast";
import {
  closeBotPage,
  openBotPage,
  setBotPageTab,
  setDrawerOpen,
  useUi,
  type BotPageTab,
} from "../../state/ui.ts";
import { BotSettingsView } from "../botEditor/BotSettingsView.tsx";
import { ConnectorsSection } from "./ConnectorsSection.tsx";
import { KnowledgeTab } from "./KnowledgeTab.tsx";

/**
 * A bot's page: a cover in the bot's color, its avatar and name, and two tabs:
 * Settings (what it runs and how) and Knowledge (what it remembers).
 */
export function BotPage({ botId, tab }: { botId: string; tab: BotPageTab }) {
  const bot = useActivity((s) => s.bots[botId]);
  const ready = useActivity((s) => s.ready);
  const anyModal = useUi((s) => s.settings !== null || s.paletteOpen || s.createBotOpen);
  useEscape(closeBotPage, !anyModal, "screen");
  if (!bot) {
    return (
      <div className="flex h-full items-center justify-center text-[14px] text-ink-60">
        {ready ? "This bot no longer exists." : <Spinner />}
      </div>
    );
  }
  return <BotPageBody bot={bot} tab={tab} />;
}

function BotPageBody({ bot, tab }: { bot: Bot; tab: BotPageTab }) {
  const host = useConnection((s) => s.serverInfo?.hostname ?? "your gateway");
  const summary = useBotModelSummary(bot);
  return (
    <div className="relative flex h-full min-h-0 flex-col bg-panel">
      <div className="app-drag absolute inset-x-0 top-0 z-10 flex h-[60px] items-center gap-1.5 pr-[calc(0.75rem+var(--beside))] pl-3 max-md:pl-lights">
        <IconButton
          label="Open sidebar"
          round
          className="md:hidden"
          onClick={() => setDrawerOpen(true)}
        >
          <MenuIcon className={ICON} />
        </IconButton>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() =>
            void duplicateBot(bot)
              .then((copy) => {
                toast(`Made ${copy.name}.`);
                openBotPage(copy.id);
              })
              .catch((e: unknown) => toast(errorText(e)))
          }
          className="h-9 rounded-full border border-line bg-elevated px-4 text-[15px] transition-colors hover:bg-elevated-hover"
        >
          Create a copy
        </button>
        <IconButton label="Close" round onClick={closeBotPage}>
          <X className={ICON} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          aria-hidden
          className="h-[124px] w-full"
          style={{
            background: `radial-gradient(120% 140% at 20% 0%, color-mix(in srgb, var(--av-${bot.avatar.color}) 55%, transparent), transparent 70%), linear-gradient(180deg, color-mix(in srgb, var(--av-${bot.avatar.color}) 22%, var(--board)), var(--board))`,
          }}
        />
        <div className="mx-auto w-full max-w-[904px] px-6 pb-10 max-sm:px-4">
          <div className="-mt-9 flex items-end gap-4 pl-2">
            <span className="avatar-host rounded-[22px] bg-panel p-1">
              <BlobAvatar avatar={bot.avatar} size={64} state="idle" seed={bot.id} />
            </span>
          </div>
          <div className="flex flex-col gap-1 px-3 pt-1">
            <h1 className="truncate text-[26px] leading-8 font-medium">{bot.name}</h1>
            <div className="flex items-center gap-1 text-[15px] leading-[22px] text-ink-60">
              <Lock className="size-3.5 shrink-0 [stroke-width:1.75]" />
              <span className="truncate">
                Private to you · {summary} · on {host}
              </span>
            </div>
          </div>
          <Tabs
            className="px-1 pt-4 pb-2.5"
            value={tab}
            onChange={setBotPageTab}
            options={[
              ["settings", "Settings"],
              ["knowledge", "Knowledge"],
            ]}
          />
          <div className="mt-2.5">
            {tab === "knowledge" ? (
              <KnowledgeTab bot={bot} />
            ) : (
              <div className="flex flex-col gap-6">
                <ConnectorsSection bot={bot} />
                <BotSettingsView key={bot.id} bot={bot} page />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
