import { type Bot, type Group, MAX_GROUP_BOTS } from "@open-bot/contracts";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { toggleMuted, useMuted } from "@open-bot/client/state/attention";
import { groupTitle, presenceText, updateGroup, useGroups } from "@open-bot/client/state/groups";
import { toast } from "@open-bot/client/state/toast";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import { Plus, Settings, Trash2, X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { GroupAvatar, PHASE_BLOB } from "../../components/GroupAvatar.tsx";
import {
  Button,
  ConfirmSheet,
  cx,
  Icon,
  IconButton,
  PANE_CARD,
  SectionLabel,
  Sheet,
  Tabs,
  Text,
  Toggle,
} from "../../components/ui.tsx";
import { navigate, type RootStackParams } from "../../navigation.ts";
import { useColors } from "../../theme.ts";
import { LibraryTab } from "../botEditor/LibraryTab.tsx";
import { aboutBot, BotLine } from "./BotPick.tsx";
import { DeleteGroupSheet } from "./DeleteGroupSheet.tsx";

/**
 * A group's details (web's GroupDetails) as an iOS sheet, like a bot's: who's in it, what it's for,
 * its files. The gear opens its settings.
 */
export function GroupDetailsScreen() {
  const navigation = useNavigation();
  const { params } = useRoute<RouteProp<RootStackParams, "GroupDetails">>();
  const group = useGroups((s) => s.groups[params.groupId]);
  const [tab, setTab] = useState<"members" | "library">("members");
  // Deleted (here or on another device): close.
  useEffect(() => {
    if (!group && navigation.canGoBack()) navigation.goBack();
  }, [group, navigation]);
  if (!group) return <View className="flex-1 bg-panel" />;
  const openSettings = () => navigate("GroupSettings", { groupId: group.id });
  return (
    <View className="flex-1 bg-panel">
      <View className="h-14 flex-row items-center gap-2 px-3">
        <IconButton label="Group settings" icon={Settings} round onPress={openSettings} />
        <View className="flex-1" />
        <IconButton label="Close" icon={X} size={22} round onPress={() => navigation.goBack()} />
      </View>
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-6 px-4 pb-10"
      >
        <Profile group={group} tab={tab} onTab={setTab} onOpenSettings={openSettings} />
        {tab === "library" ? (
          <LibraryTab id={group.id} name="this group" />
        ) : (
          <>
            {group.description ? (
              <View>
                <SectionLabel>What it's for</SectionLabel>
                <Text className={cx(PANE_CARD, "px-3.5 py-3 text-[15px] leading-[22px]")}>
                  {group.description}
                </Text>
              </View>
            ) : null}
            <Members group={group} />
            <ChatOptions group={group} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Profile({
  group,
  tab,
  onTab,
  onOpenSettings,
}: {
  group: Group;
  tab: "members" | "library";
  onTab: (tab: "members" | "library") => void;
  onOpenSettings: () => void;
}) {
  const title = useActivity((s) => groupTitle(group, s.bots));
  return (
    <View className="items-center gap-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Group settings"
        onPress={onOpenSettings}
      >
        {({ pressed }) => <GroupAvatar group={group} size={72} hopping={pressed} />}
      </Pressable>
      <Text className="mt-2 text-center text-[19px] leading-6 font-medium" numberOfLines={2}>
        {title}
      </Text>
      <Text className="text-[14px] leading-[20px] text-ink-60">
        {group.memberIds.length === 1 ? "1 bot" : `${group.memberIds.length} bots`} and you
      </Text>
      <Tabs
        className="mt-3"
        value={tab}
        onChange={onTab}
        options={[
          ["members", "Members"],
          ["library", "Library"],
        ]}
      />
    </View>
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
      <SectionLabel>Members</SectionLabel>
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

function ChatOptions({ group }: { group: Group }) {
  const colors = useColors();
  const muted = useMuted((s) => s.ids.includes(group.id));
  const [confirming, setConfirming] = useState(false);
  return (
    <View>
      <SectionLabel>This chat</SectionLabel>
      <View className={cx(PANE_CARD, "p-1")}>
        <View className="min-h-[52px] flex-row items-center gap-3 px-2.5 py-1.5">
          <View className="min-w-0 flex-1">
            <Text className="text-[15px] leading-5">Mute</Text>
            <Text className="text-[14px] leading-[19px] text-ink-40">
              On this device, only when a bot needs you
            </Text>
          </View>
          <Toggle label="Mute" checked={muted} onChange={() => toggleMuted(group.id)} />
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => setConfirming(true)}
          className="min-h-[52px] flex-row items-center gap-3 rounded-lg px-2.5 active:bg-pressed"
        >
          <Icon icon={Trash2} size={18} color={colors.red} />
          <Text className="text-[15px] text-red">Delete group chat…</Text>
        </Pressable>
      </View>
      <DeleteGroupSheet group={group} visible={confirming} onClose={() => setConfirming(false)} />
    </View>
  );
}
