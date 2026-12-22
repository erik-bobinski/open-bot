import type { Bot } from "@open-bot/contracts";
import { appAppliesTo } from "@open-bot/contracts";
import { Plug } from "lucide-react";
import { useMemo } from "react";

import { cx, ICON, PageSection, RowCard, SECTION_ACTION, Toggle } from "../../components/ui.tsx";
import { setAppForBot, useAppsLoaded } from "@open-bot/client/apps";
import { errorText } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { toast } from "@open-bot/client/state/toast";
import { setAppsOpen } from "../../state/ui.ts";
import { AppIcon } from "../apps/ConnectApps.tsx";

/** "Bot's connectors": which connected apps this bot gets. */
export function ConnectorsSection({ bot }: { bot: Bot }) {
  const apps = useAppsLoaded();
  const botMap = useActivity((s) => s.bots);
  const allIds = useMemo(() => Object.keys(botMap), [botMap]);
  return (
    <PageSection
      label="Connectors"
      title={`${bot.name}'s connectors`}
      action={
        <button type="button" onClick={() => setAppsOpen(true)} className={SECTION_ACTION}>
          Connect apps
        </button>
      }
    >
      <RowCard>
        {apps && apps.length > 0 ? (
          apps.map((app) => {
            const on = appAppliesTo(app, bot.id);
            return (
              <div key={app.id} className="flex min-h-14 items-center gap-3 py-3">
                <AppIcon input={app} size={28} />
                <span
                  className={cx(
                    "min-w-0 flex-1 truncate text-[15px]",
                    !app.enabled && "text-ink-40",
                  )}
                >
                  {app.name}
                  {!app.enabled ? " · off for every bot" : ""}
                </span>
                <Toggle
                  label={`${app.name} for ${bot.name}`}
                  checked={on}
                  onChange={(next) =>
                    void setAppForBot(app, bot.id, next, allIds).catch((e: unknown) =>
                      toast(errorText(e)),
                    )
                  }
                />
              </div>
            );
          })
        ) : (
          <button
            type="button"
            onClick={() => setAppsOpen(true)}
            className="-mx-3.5 flex min-h-14 items-center gap-3 rounded-2xl px-3.5 py-3 text-left text-[15px] leading-[22px] transition-colors hover:bg-elevated-hover"
          >
            <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-line-strong text-ink-60">
              <Plug className={ICON} />
            </span>
            <span>Connect GitHub, Notion, a browser and more. Every bot can use them.</span>
          </button>
        )}
      </RowCard>
    </PageSection>
  );
}
