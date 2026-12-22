import type { Bot } from "@open-bot/contracts";
import { appAppliesTo } from "@open-bot/contracts";
import { setAppForBot, useAppsLoaded } from "@open-bot/client/apps";
import { errorText } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { toast } from "@open-bot/client/state/toast";
import { Plug } from "lucide-react-native";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { CARD, cx, Icon, SectionLabel, Text, Toggle } from "../../components/ui.tsx";
import { navigate } from "../../navigation.ts";
import { AppIcon } from "../settings/AppsSection.tsx";

/** Web's "Bot's connectors": which connected apps this bot gets. */
export function ConnectorsSection({ bot }: { bot: Bot }) {
  const apps = useAppsLoaded();
  const botMap = useActivity((s) => s.bots);
  const allIds = useMemo(() => Object.keys(botMap), [botMap]);
  const manage = () => navigate("Settings", { section: "apps" });
  return (
    <View className="mb-2">
      <SectionLabel
        action={
          <Pressable
            accessibilityRole="button"
            onPress={manage}
            className="rounded-full px-2 py-1 active:bg-pressed"
          >
            <Text className="text-[14px] text-ink-60">Connect apps</Text>
          </Pressable>
        }
      >
        {bot.name}'s connectors
      </SectionLabel>
      <View className={CARD}>
        {apps && apps.length > 0 ? (
          apps.map((app, i) => (
            <View
              key={app.id}
              className={cx(
                "min-h-[52px] flex-row items-center gap-3 px-4 py-2",
                i > 0 && "border-t border-line",
              )}
            >
              <AppIcon input={app} size={30} />
              <Text
                className={cx("flex-1 text-[15px]", !app.enabled && "text-ink-40")}
                numberOfLines={1}
              >
                {app.name}
                {!app.enabled ? " · off for every bot" : ""}
              </Text>
              <Toggle
                label={`${app.name} for ${bot.name}`}
                checked={appAppliesTo(app, bot.id)}
                onChange={(on) =>
                  void setAppForBot(app, bot.id, on, allIds).catch((e: unknown) =>
                    toast(errorText(e)),
                  )
                }
              />
            </View>
          ))
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={manage}
            className="min-h-14 flex-row items-center gap-3 px-3.5 py-3 active:bg-pressed"
          >
            <View className="size-8 items-center justify-center rounded-lg border border-line-strong">
              <Icon icon={Plug} size={17} />
            </View>
            <Text className="flex-1 text-[15px]">
              Connect GitHub, Notion, a browser and more. Every bot can use them.
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
