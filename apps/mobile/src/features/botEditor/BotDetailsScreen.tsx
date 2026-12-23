import type { Bot, Thread } from "@open-bot/contracts";
import { AVATAR_HEX } from "@open-bot/client/avatar";
import { duplicateBot, errorText } from "@open-bot/client/state/actions";
import { latestThreadOfBot, useActivity } from "@open-bot/client/state/activity";
import { useConnection } from "@open-bot/client/state/connection";
import { useGroups } from "@open-bot/client/state/groups";
import { useBotModelSummary } from "@open-bot/client/state/providers";
import { useThreadViews } from "@open-bot/client/state/threads";
import { toast } from "@open-bot/client/state/toast";
import { computerActive } from "@open-bot/client/state/transcript";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import {
  ChevronLeft,
  ChevronRight,
  Lock,
  Monitor,
  Settings,
  UsersRound,
  X,
} from "lucide-react-native";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { BlobAvatar, blobStateFor } from "../../components/BlobAvatar.tsx";
import { cx, Icon, IconButton, PANE_CARD, SectionLabel, Tabs, Text } from "../../components/ui.tsx";
import { currentThreadId, navigate, type RootStackParams } from "../../navigation.ts";
import { useColors } from "../../theme.ts";
import { ScreenThumb } from "../computer/ScreenThumb.tsx";
import { BotSettingsView } from "./BotSettingsView.tsx";
import { ConnectorsSection } from "./ConnectorsSection.tsx";
import { CronsSection } from "./CronsSection.tsx";
import { KnowledgeTab } from "./KnowledgeTab.tsx";
import { LibraryTab } from "./LibraryTab.tsx";
import { desktopFor, setComputerTarget } from "@open-bot/client/state/computer";

type View_ = "info" | "settings" | "knowledge";
type InfoTab = "activity" | "library";

/**
 * Web's details pane and bot page as an iOS sheet. Info: the bot up top, then Activity (about,
 * crons, computer) and Library (its files). The gear opens its page: a cover in its colour and
 * Settings / Knowledge tabs, plus Create a copy.
 */
export function BotDetailsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParams, "BotDetails">>();
  const { params } = useRoute<RouteProp<RootStackParams, "BotDetails">>();
  const bot = useActivity((s) => s.bots[params.botId]);
  const [view, setView] = useState<View_>(params.view ?? "info");
  const [tab, setTab] = useState<InfoTab>("activity");
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [paramView, setParamView] = useState(params.view);
  // Navigating here again (e.g. the roster's "Rename" while open) switches the view.
  if (params.view !== paramView) {
    setParamView(params.view);
    if (params.view) setView(params.view);
  }
  const rename = params.rename === true;
  if (rename && view !== "settings") setView("settings");

  // Deleted (here or on another device): close.
  useEffect(() => {
    if (!bot && navigation.canGoBack()) navigation.goBack();
  }, [bot, navigation]);

  if (!bot) return <View className="flex-1 bg-panel" />;
  const close = () => navigation.goBack();
  const page = view !== "info";

  const header = (
    <View className="h-14 flex-row items-center gap-2 px-3">
      {page ? (
        <IconButton
          label="Back"
          icon={ChevronLeft}
          size={22}
          round
          onPress={() => setView("info")}
        />
      ) : (
        <IconButton
          label="Bot settings"
          icon={Settings}
          round
          onPress={() => setView("settings")}
        />
      )}
      <View className="flex-1" />
      {page ? <CopyButton bot={bot} /> : null}
      <IconButton label="Close" icon={X} size={22} round onPress={close} />
    </View>
  );

  if (page) {
    const pageHead = (
      <PageHead bot={bot} tab={view === "knowledge" ? "knowledge" : "settings"} onTab={setView} />
    );
    return (
      <View accessibilityLabel={`${bot.name}'s page`} className="flex-1 bg-panel">
        {header}
        {view === "knowledge" ? (
          <ScrollView
            ref={scroll}
            className="flex-1"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets
            contentContainerClassName="gap-4 px-4 pb-10"
          >
            {pageHead}
            <KnowledgeTab bot={bot} scroll={scroll} />
          </ScrollView>
        ) : (
          <BotSettingsView
            key={bot.id}
            bot={bot}
            rename={rename}
            header={
              <>
                {pageHead}
                <ConnectorsSection bot={bot} />
              </>
            }
            onRenamed={() => navigation.setParams({ rename: false })}
            beforeDelete={() => {
              // Take the chat out from under this sheet so deleting doesn't open another bot's
              // chat; closing then lands on the roster.
              const state = navigation.getState();
              navigation.reset({
                ...state,
                index: 1,
                routes: [state.routes[0]!, state.routes[state.index]!],
              });
            }}
          />
        )}
      </View>
    );
  }

  return (
    <View accessibilityLabel={`${bot.name} details`} className="flex-1 bg-panel">
      {header}
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-6 px-4 pb-10"
      >
        <Profile bot={bot} tab={tab} onTab={setTab} onOpenPage={() => setView("settings")} />
        {tab === "library" ? (
          <LibraryTab id={bot.id} name={bot.name} />
        ) : (
          <>
            <About bot={bot} onEdit={() => setView("settings")} />
            <CronsSection bot={bot} />
            <ComputerSection bot={bot} onTurnOn={() => setView("settings")} />
            <GroupSection bot={bot} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** The chat this sheet is about: the one under it, else the bot's latest. */
function useBotThread(botId: string): Thread | undefined {
  return useActivity((s) => {
    const current = currentThreadId();
    const thread = current ? s.threads[current] : undefined;
    return thread?.botId === botId ? thread : latestThreadOfBot(s.threads, botId);
  });
}

function Profile({
  bot,
  tab,
  onTab,
  onOpenPage,
}: {
  bot: Bot;
  tab: InfoTab;
  onTab: (tab: InfoTab) => void;
  onOpenPage: () => void;
}) {
  const thread = useBotThread(bot.id);
  const modelLabel = useBotModelSummary(bot);
  return (
    <View className="items-center gap-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${bot.name}'s page`}
        onPress={onOpenPage}
      >
        {({ pressed }) => (
          <BlobAvatar
            avatar={bot.avatar}
            size={72}
            state={blobStateFor(thread?.status)}
            seed={bot.id}
            hopping={pressed}
          />
        )}
      </Pressable>
      <Text className="mt-2 text-[19px] leading-6 font-medium" numberOfLines={1}>
        {bot.name}
      </Text>
      <Text className="text-[14px] leading-[20px] text-ink-60" numberOfLines={1}>
        {modelLabel}
      </Text>
      <Tabs
        className="mt-3"
        value={tab}
        onChange={onTab}
        options={[
          ["activity", "Activity"],
          ["library", "Library"],
        ]}
      />
    </View>
  );
}

/** The bot's instructions, folded to a few lines. */
function About({ bot, onEdit }: { bot: Bot; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  const text = bot.instructions.trim();
  const long = text.length > 220 || text.split("\n").length > 4;
  return (
    <View>
      <SectionLabel>About</SectionLabel>
      <View className={PANE_CARD}>
        {text ? (
          <>
            <Text
              className="px-3.5 pt-3 text-[15px] leading-[22px]"
              numberOfLines={open || !long ? undefined : 4}
            >
              {text}
            </Text>
            {long ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setOpen(!open)}
                className="items-center py-2.5 active:bg-pressed"
              >
                <Text className="text-[15px] text-ink-60">{open ? "Show less" : "Show more"}</Text>
              </Pressable>
            ) : (
              <View className="h-3" />
            )}
          </>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={onEdit}
            className="px-3.5 py-3 active:bg-pressed"
          >
            <Text className="text-[15px] text-ink-60">
              No instructions yet. Tell {bot.name} what it's for in its settings.
            </Text>
          </Pressable>
        )}
        <Text
          selectable
          className="px-3.5 pb-3 font-mono text-[13px] leading-[18px] text-ink-40"
          numberOfLines={1}
          ellipsizeMode="middle"
        >
          {bot.cwd}
        </Text>
      </View>
    </View>
  );
}

function ComputerSection({ bot, onTurnOn }: { bot: Bot; onTurnOn: () => void }) {
  const colors = useColors();
  const threadId = useActivity((s) => latestThreadOfBot(s.threads, bot.id)?.id);
  const view = useThreadViews((s) => (threadId ? s[threadId] : undefined));
  // The thumbnail (and the computer it opens) shows this bot's desktop.
  useEffect(() => setComputerTarget(desktopFor(bot)), [bot]);
  return (
    <View>
      <SectionLabel>Computer</SectionLabel>
      {bot.computerUse ? (
        <ScreenThumb botName={bot.name} active={computerActive(view)} />
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={onTurnOn}
          className={cx(PANE_CARD, "flex-row items-center gap-3 px-3.5 py-3 active:bg-pressed")}
        >
          <Icon icon={Monitor} size={20} color={colors.ink40} />
          <View className="min-w-0 flex-1">
            <Text className="text-[15px]">{bot.name}'s computer</Text>
            <Text className="text-[14px] text-ink-40">Off · turn it on in settings</Text>
          </View>
          <Icon icon={ChevronRight} size={18} color={colors.ink30} />
        </Pressable>
      )}
    </View>
  );
}

/** Starts a group chat with this bot in it (web has the button in the chat's header). */
function GroupSection({ bot }: { bot: Bot }) {
  const colors = useColors();
  const canGroup = useGroups((s) => s.ready);
  if (!canGroup) return null;
  return (
    <View>
      <SectionLabel>Group chats</SectionLabel>
      <Pressable
        accessibilityRole="button"
        onPress={() => navigate("NewGroup", { memberIds: [bot.id] })}
        className={cx(PANE_CARD, "flex-row items-center gap-3 px-3.5 py-3 active:bg-pressed")}
      >
        <Icon icon={UsersRound} size={20} color={colors.ink60} />
        <View className="min-w-0 flex-1">
          <Text className="text-[15px]">New group chat</Text>
          <Text className="text-[14px] text-ink-40" numberOfLines={1}>
            With {bot.name} and your other bots
          </Text>
        </View>
        <Icon icon={ChevronRight} size={18} color={colors.ink30} />
      </Pressable>
    </View>
  );
}

/** The bot page's head: a cover in the bot's colour, the avatar, name and Settings / Knowledge. */
function PageHead({
  bot,
  tab,
  onTab,
}: {
  bot: Bot;
  tab: "settings" | "knowledge";
  onTab: (tab: View_) => void;
}) {
  const colors = useColors();
  const host = useConnection((s) => s.serverInfo?.hostname ?? "your gateway");
  const summary = useBotModelSummary(bot);
  const ink = AVATAR_HEX[bot.avatar.color] ?? AVATAR_HEX.white;
  return (
    <View className="-mx-4 mb-1">
      <View className="h-24" style={{ backgroundColor: ink, opacity: 0.32 }} />
      <View className="-mt-10 px-4">
        <View className="ml-1 self-start rounded-[22px] bg-panel p-1">
          <BlobAvatar avatar={bot.avatar} size={64} state="idle" seed={bot.id} />
        </View>
        <Text className="mt-1.5 pl-1 text-[24px] leading-8 font-medium" numberOfLines={1}>
          {bot.name}
        </Text>
        <View className="mt-0.5 flex-row items-center gap-1 pl-1">
          <Lock size={13} color={colors.ink60} strokeWidth={1.8} />
          <Text className="shrink text-[14px] text-ink-60" numberOfLines={1}>
            Private to you · {summary} · on {host}
          </Text>
        </View>
        <Tabs
          className="mt-3 -ml-1"
          value={tab}
          onChange={onTab}
          options={[
            ["settings", "Settings"],
            ["knowledge", "Knowledge"],
          ]}
        />
      </View>
    </View>
  );
}

/** "Create a copy": the copy's chat opens once it's made. */
function CopyButton({ bot }: { bot: Bot }) {
  const [busy, setBusy] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={() => {
        setBusy(true);
        duplicateBot(bot)
          .then((copy) => toast(`Made ${copy.name}.`))
          .catch((e: unknown) => toast(errorText(e)))
          .finally(() => setBusy(false));
      }}
      className={cx(
        "h-10 justify-center rounded-full border border-line bg-elevated px-4 active:bg-elevated-hover",
        busy && "opacity-50",
      )}
    >
      <Text className="text-[15px]">Create a copy</Text>
    </Pressable>
  );
}
