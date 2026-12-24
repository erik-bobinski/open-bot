import { type Bot, type Group, MAX_GROUP_BOTS } from "@open-bot/contracts";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { toggleMuted, useMuted } from "@open-bot/client/state/attention";
import { groupTitle, presenceText, updateGroup, useGroups } from "@open-bot/client/state/groups";
import { useBotLibrary } from "@open-bot/client/state/knowledge";
import { toast } from "@open-bot/client/state/toast";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackNavigationProp,
} from "@react-navigation/native-stack";
import { Bell, FolderOpen, Plus, Trash2, UsersRound } from "lucide-react-native";
import { createContext, use, useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import {
  DetailsHead,
  howMany,
  PageRow,
  RowGroup,
  SwitchRow,
} from "../../components/DetailsRows.tsx";
import { GroupAvatar, PHASE_BLOB } from "../../components/GroupAvatar.tsx";
import { SheetPage } from "../../components/SheetPage.tsx";
import { Button, ConfirmSheet, cx, Icon, PANE_CARD, Sheet, Text } from "../../components/ui.tsx";
import { navigate, type RootStackParams } from "../../navigation.ts";
import { useColors } from "../../theme.ts";
import { LibraryTab } from "../botEditor/LibraryTab.tsx";
import { aboutBot, BotLine } from "./BotPick.tsx";
import { DeleteGroupSheet } from "./DeleteGroupSheet.tsx";

type Pages = { Overview: undefined; Members: undefined; Library: undefined };
const Stack = createNativeStackNavigator<Pages>();

const GroupContext = createContext<Group | null>(null);
/** The group the sheet is about. */
const useGroup = (): Group => use(GroupContext)!;

/**
 * A group's details (web's GroupDetails) as an iOS sheet, laid out like a bot's: what it is, then who's
 * in it, its files and its notifications. Edit opens its settings.
 */
export function GroupDetailsScreen() {
  const navigation = useNavigation();
  const { params } = useRoute<RouteProp<RootStackParams, "GroupDetails">>();
  const group = useGroups((s) => s.groups[params.groupId]);
  // Deleted (here or on another device): close.
  useEffect(() => {
    if (!group && navigation.canGoBack()) navigation.goBack();
  }, [group, navigation]);
  if (!group) return <View className="flex-1 bg-panel" />;
  return (
    <GroupContext value={group}>
      <Stack.Navigator key={group.id} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Overview" component={Overview} />
        <Stack.Screen name="Members" component={MembersPage} />
        <Stack.Screen name="Library" component={LibraryPage} />
      </Stack.Navigator>
    </GroupContext>
  );
}

function Overview() {
  const group = useGroup();
  const pages = useNavigation<NativeStackNavigationProp<Pages>>();
  const title = useActivity((s) => groupTitle(group, s.bots));
  const files = useBotLibrary(group.id).items?.length;
  const muted = useMuted((s) => s.ids.includes(group.id));
  const [deleting, setDeleting] = useState(false);
  const bots = group.memberIds.length;
  return (
    <SheetPage>
      <DetailsHead
        picture={<GroupAvatar group={group} size={88} />}
        name={title}
        about={group.description || `${bots === 1 ? "1 bot" : `${bots} bots`} and you`}
        onEdit={() => navigate("GroupSettings", { groupId: group.id })}
      />
      <RowGroup>
        <PageRow
          icon={UsersRound}
          label="Members"
          value={bots === 1 ? "1 bot" : `${bots} bots`}
          onPress={() => pages.navigate("Members")}
        />
        <PageRow
          icon={FolderOpen}
          label="Library"
          value={howMany(files, "file", "files")}
          onPress={() => pages.navigate("Library")}
        />
      </RowGroup>
      <RowGroup
        hint={
          muted
            ? "On this device, you only hear from it when a bot needs you."
            : "When a bot writes or needs you, on this device."
        }
      >
        <SwitchRow
          icon={Bell}
          label="Notifications"
          checked={!muted}
          onChange={() => toggleMuted(group.id)}
        />
      </RowGroup>
      <RowGroup>
        <PageRow
          icon={Trash2}
          label="Delete group chat…"
          danger
          onPress={() => setDeleting(true)}
        />
      </RowGroup>
      <DeleteGroupSheet group={group} visible={deleting} onClose={() => setDeleting(false)} />
    </SheetPage>
  );
}

function LibraryPage() {
  return (
    <SheetPage title="Library">
      <LibraryTab id={useGroup().id} name="this group" />
    </SheetPage>
  );
}

function MembersPage() {
  return (
    <SheetPage title="Members">
      <Members group={useGroup()} />
    </SheetPage>
  );
}

function Members({ group }: { group: Group }) {
  const colors = useColors();
  const bots = useActivity((s) => s.bots);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  // Whoever is asked about stays named while the question slides away.
  const [removing, setRemoving] = useState<Bot | null>(null);
  const [asking, setAsking] = useState(false);
  const members = group.memberIds.flatMap((id) => bots[id] ?? []);
  const others = Object.values(bots)
    .filter((b) => !group.memberIds.includes(b.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const full = members.length >= MAX_GROUP_BOTS;

  const set = async (memberIds: ReadonlyArray<string>) => {
    setBusy(true);
    try {
      await updateGroup(group, { memberIds });
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };

  return (
    <View>
      <View className={cx(PANE_CARD, "p-1")}>
        {members.map((bot) => {
          const turn = group.turns.find((t) => t.botId === bot.id);
          return (
            <Pressable
              key={bot.id}
              accessibilityRole="button"
              accessibilityLabel={`Open ${bot.name}'s chat`}
              onPress={() => void openBot(bot.id).catch((e: unknown) => toast(errorText(e)))}
              className="min-h-[52px] flex-row items-center gap-3 rounded-lg px-2.5 py-1.5 active:bg-pressed"
            >
              <BlobAvatar
                avatar={bot.avatar}
                size={32}
                state={turn ? PHASE_BLOB[turn.phase] : "idle"}
                seed={bot.id}
              />
              <View className="min-w-0 flex-1">
                <Text className="text-[15px] leading-5" numberOfLines={1}>
                  {bot.name}
                </Text>
                <Text className="text-[14px] leading-[19px] text-ink-40" numberOfLines={1}>
                  {turn
                    ? presenceText([turn], bots)
                        .replace(`${bot.name} is `, "")
                        .replace(`${bot.name} · `, "")
                        .replace(/^./, (c) => c.toUpperCase())
                    : aboutBot(bot) || "No instructions yet"}
                </Text>
              </View>
              {members.length > 1 ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy}
                  accessibilityLabel={`Remove ${bot.name}`}
                  onPress={() => {
                    setRemoving(bot);
                    setAsking(true);
                  }}
                >
                  Remove
                </Button>
              ) : null}
            </Pressable>
          );
        })}
        {others.length > 0 && !full ? (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => setAdding(true)}
            className={cx(
              "min-h-[52px] flex-row items-center gap-3 rounded-lg px-2.5 active:bg-pressed",
              busy && "opacity-40",
            )}
          >
            <View className="size-8 items-center justify-center rounded-full bg-field">
              <Icon icon={Plus} size={16} color={colors.ink60} />
            </View>
            <Text className="text-[15px] text-ink-60">Add members</Text>
          </Pressable>
        ) : null}
      </View>
      {full ? (
        <Text className="mt-2 px-3.5 text-[13px] leading-[18px] text-ink-40">
          A group chat can have up to {MAX_GROUP_BOTS} bots.
        </Text>
      ) : others.length === 0 ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => navigate("CreateBot")}
          className="mt-2 self-start px-3.5 active:opacity-60"
        >
          <Text className="text-[13px] leading-[18px] text-ink-40">
            Create more bots to add them here
          </Text>
        </Pressable>
      ) : null}
      <Sheet visible={adding} onClose={() => setAdding(false)} title="Add members" scroll={false}>
        <ScrollView className="max-h-[480px]" contentContainerClassName="px-3 pb-1">
          {others.map((bot) => (
            <Pressable
              key={bot.id}
              accessibilityRole="button"
              accessibilityLabel={`Add ${bot.name}`}
              onPress={() => {
                setAdding(false);
                void set([...group.memberIds, bot.id]);
              }}
              className="min-h-[52px] flex-row items-center gap-3 rounded-xl px-2.5 py-1.5 active:bg-pressed"
            >
              <BotLine bot={bot} />
            </Pressable>
          ))}
        </ScrollView>
      </Sheet>
      <ConfirmSheet
        visible={asking}
        title={`Remove ${removing?.name ?? ""}?`}
        confirmLabel="Remove"
        loading={busy}
        onCancel={() => !busy && setAsking(false)}
        onConfirm={() => void set(group.memberIds.filter((id) => id !== removing?.id))}
      >
        It stops reading this chat and forgets where it was in it. Its messages stay, and you can
        add it back later.
      </ConfirmSheet>
    </View>
  );
}
