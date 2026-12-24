import { appAppliesTo, type Bot } from "@open-bot/contracts";
import { useAppsLoaded } from "@open-bot/client/apps";
import { duplicateBot, errorText } from "@open-bot/client/state/actions";
import { latestThreadOfBot, useActivity } from "@open-bot/client/state/activity";
import { toggleMuted, useMuted } from "@open-bot/client/state/attention";
import { desktopFor, setComputerTarget } from "@open-bot/client/state/computer";
import { useBotCrons } from "@open-bot/client/state/crons";
import { useGroups } from "@open-bot/client/state/groups";
import { useBotLibrary, useBotMemory } from "@open-bot/client/state/knowledge";
import { useBotModelSummary } from "@open-bot/client/state/providers";
import { useThreadViews } from "@open-bot/client/state/threads";
import { toast } from "@open-bot/client/state/toast";
import { computerActive } from "@open-bot/client/state/transcript";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackNavigationProp,
} from "@react-navigation/native-stack";
import {
  Bell,
  BookOpen,
  Clock,
  Copy,
  Ellipsis,
  FolderOpen,
  Monitor,
  Plug,
  UsersRound,
} from "lucide-react-native";
import { createContext, use, useEffect, useRef, useState, type ComponentRef } from "react";
import { type ScrollView, View } from "react-native";

import { BlobAvatar, blobStateFor } from "../../components/BlobAvatar.tsx";
import {
  DetailsHead,
  howMany,
  PageRow,
  RowGroup,
  SwitchRow,
} from "../../components/DetailsRows.tsx";
import { Menu, MenuLayer } from "../../components/Menu.tsx";
import { SheetHeader } from "../../components/SheetHeader.tsx";
import { LeaveButton, SheetPage } from "../../components/SheetPage.tsx";
import { Button, IconButton, Text } from "../../components/ui.tsx";
import { currentThreadId, navigate, type RootStackParams } from "../../navigation.ts";
import { ScreenThumb } from "../computer/ScreenThumb.tsx";
import { BotSettingsView } from "./BotSettingsView.tsx";
import { ConnectorsSection } from "./ConnectorsSection.tsx";
import { CronsPage } from "./CronsSection.tsx";
import { KnowledgeTab } from "./KnowledgeTab.tsx";
import { LibraryTab } from "./LibraryTab.tsx";

type Pages = {
  Overview: undefined;
  Edit: undefined;
  Library: undefined;
  Computer: undefined;
  Apps: undefined;
  Crons: undefined;
  Knowledge: undefined;
};
const Stack = createNativeStackNavigator<Pages>();
const usePages = () => useNavigation<NativeStackNavigationProp<Pages>>();

interface Sheet extends Pick<Parameters<typeof BotSettingsView>[0], "rename" | "beforeDelete"> {
  readonly bot: Bot;
}
const SheetContext = createContext<Sheet | null>(null);
const useSheet = (): Sheet => use(SheetContext)!;
/** The bot the sheet is about. */
const useBot = (): Bot => useSheet().bot;

/**
 * A bot's details as an iOS sheet: who it is, then a row for everything about it with how that is now,
 * each opening a page. Edit is its look, name and settings; the chat list opens that directly.
 */
export function BotDetailsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParams, "BotDetails">>();
  const { params } = useRoute<RouteProp<RootStackParams, "BotDetails">>();
  const bot = useActivity((s) => s.bots[params.botId]);
  // Deleted (here or on another device): close.
  useEffect(() => {
    if (!bot && navigation.canGoBack()) navigation.goBack();
  }, [bot, navigation]);
  if (!bot) return <View className="flex-1 bg-panel" />;
  const beforeDelete = () => {
    // Take the chat out from under this sheet so deleting doesn't open another bot's chat; closing
    // then lands on the roster.
    const state = navigation.getState();
    navigation.reset({
      ...state,
      index: 1,
      routes: [state.routes[0]!, state.routes[state.index]!],
    });
  };
  return (
    <SheetContext value={{ bot, rename: params.rename === true, beforeDelete }}>
      <MenuLayer>
        <Stack.Navigator
          key={bot.id}
          initialRouteName={params.view === "settings" ? "Edit" : "Overview"}
          screenOptions={{ headerShown: false }}
        >
          <Stack.Screen name="Overview" component={Overview} />
          <Stack.Screen name="Edit" component={EditPage} />
          <Stack.Screen name="Library" component={LibraryPage} />
          <Stack.Screen name="Computer" component={ComputerPage} />
          <Stack.Screen name="Apps" component={AppsPage} />
          <Stack.Screen name="Crons" component={BotCronsPage} />
          <Stack.Screen name="Knowledge" component={KnowledgePage} />
        </Stack.Navigator>
      </MenuLayer>
    </SheetContext>
  );
}

function Overview() {
  const bot = useBot();
  const pages = usePages();
  // The chat this sheet is about: the one under it, else the bot's latest.
  const thread = useActivity((s) => {
    const current = s.threads[currentThreadId() ?? ""];
    return current?.botId === bot.id ? current : latestThreadOfBot(s.threads, bot.id);
  });
  const atWork = useThreadViews((s) => computerActive(thread ? s[thread.id] : undefined));
  const summary = useBotModelSummary(bot);
  const files = useBotLibrary(bot.id).items?.length;
  const crons = useBotCrons(bot.id).crons?.filter((cron) => cron.active).length;
  const { profile, rules } = useBotMemory(bot.id);
  const apps = useAppsLoaded()?.filter((a) => a.enabled && appAppliesTo(a, bot.id)).length;
  const muted = useMuted((s) => s.ids.includes(bot.id));
  return (
    <SheetPage action={<MoreButton bot={bot} />}>
      <DetailsHead
        picture={
          <BlobAvatar
            avatar={bot.avatar}
            size={88}
            state={blobStateFor(thread?.status)}
            seed={bot.id}
          />
        }
        name={bot.name}
        about={summary}
        onEdit={() => pages.navigate("Edit")}
      />
      <RowGroup>
        <PageRow
          icon={FolderOpen}
          label="Library"
          value={howMany(files, "file", "files")}
          onPress={() => pages.navigate("Library")}
        />
        <PageRow
          icon={Monitor}
          label="Computer"
          value={!bot.computerUse ? "Off" : atWork ? "Working" : "On"}
          onPress={() => pages.navigate("Computer")}
        />
        <PageRow
          icon={Plug}
          label="Apps"
          value={howMany(apps, "app", "apps")}
          onPress={() => pages.navigate("Apps")}
        />
      </RowGroup>
      <RowGroup>
        <PageRow
          icon={Clock}
          label="Crons"
          value={howMany(crons, "on", "on")}
          onPress={() => pages.navigate("Crons")}
        />
        <PageRow
          icon={BookOpen}
          label="Knowledge"
          value={howMany(
            profile && rules ? profile.length + rules.length : undefined,
            "note",
            "notes",
          )}
          onPress={() => pages.navigate("Knowledge")}
        />
      </RowGroup>
      <RowGroup
        hint={
          muted
            ? `On this device, you only hear from ${bot.name} when it needs you.`
            : `When ${bot.name} is done or needs you, on this device.`
        }
      >
        <SwitchRow
          icon={Bell}
          label="Notifications"
          checked={!muted}
          onChange={() => toggleMuted(bot.id)}
        />
      </RowGroup>
    </SheetPage>
  );
}

/** What starts something new from this bot. */
function MoreButton({ bot }: { bot: Bot }) {
  const canGroup = useGroups((s) => s.ready);
  const at = useRef<ComponentRef<typeof View>>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const copy = () => {
    setBusy(true);
    duplicateBot(bot)
      .then((made) => toast(`Made ${made.name}.`))
      .catch((e: unknown) => toast(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <View ref={at} collapsable={false}>
        <IconButton
          label="More"
          icon={Ellipsis}
          round
          disabled={busy}
          onPress={() => setOpen(true)}
        />
      </View>
      <Menu
        anchor={at}
        visible={open}
        onClose={() => setOpen(false)}
        items={[
          ...(canGroup
            ? [
                {
                  key: "group",
                  label: "New group chat",
                  icon: UsersRound,
                  onPress: () => navigate("NewGroup", { memberIds: [bot.id] }),
                },
              ]
            : []),
          { key: "copy", label: "Create a copy", icon: Copy, onPress: copy },
        ]}
      />
    </>
  );
}

function EditPage() {
  const sheet = useSheet();
  return (
    <View className="flex-1 bg-panel">
      <SheetHeader title="Edit bot" left={<LeaveButton />} />
      <BotSettingsView key={sheet.bot.id} {...sheet} />
    </View>
  );
}

function LibraryPage() {
  const bot = useBot();
  return (
    <SheetPage title="Library">
      <LibraryTab id={bot.id} name={bot.name} />
    </SheetPage>
  );
}

function ComputerPage() {
  const bot = useBot();
  const pages = usePages();
  const threadId = useActivity((s) => latestThreadOfBot(s.threads, bot.id)?.id);
  const view = useThreadViews((s) => (threadId ? s[threadId] : undefined));
  // The picture (and the computer it opens) is of this bot's desktop.
  useEffect(() => setComputerTarget(desktopFor(bot)), [bot]);
  return (
    <SheetPage title="Computer">
      {bot.computerUse ? (
        <ScreenThumb botName={bot.name} active={computerActive(view)} />
      ) : (
        <View className="items-center gap-4 px-4 pt-6">
          <Text className="text-center text-[15px] leading-[22px] text-ink-60">
            {bot.name} doesn't use a computer. Turn that on to let it see a screen, click and type.
          </Text>
          <Button onPress={() => pages.navigate("Edit")}>Open settings</Button>
        </View>
      )}
    </SheetPage>
  );
}

function AppsPage() {
  const bot = useBot();
  return (
    <SheetPage title="Apps">
      <ConnectorsSection bot={bot} />
    </SheetPage>
  );
}

function BotCronsPage() {
  return <CronsPage bot={useBot()} />;
}

function KnowledgePage() {
  const bot = useBot();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  return (
    <SheetPage title="Knowledge" scroll={scroll}>
      <KnowledgeTab bot={bot} scroll={scroll} />
    </SheetPage>
  );
}
