import { type Avatar, type Group, MAX_GROUP_BOTS } from "@open-bot/contracts";
import { errorText } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { setDraft } from "@open-bot/client/state/drafts";
import { createGroup, nameList, updateGroup, useGroups } from "@open-bot/client/state/groups";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import { Plus, Search } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { AvatarCluster } from "../../components/GroupAvatar.tsx";
import {
  BAR_TEXT_GROWS,
  Button,
  CARD,
  cx,
  Field,
  Icon,
  Spinner,
  Text,
  TEXT_GROWS,
  TextField,
} from "../../components/ui.tsx";
import { navigate, type RootStackParams } from "../../navigation.ts";
import { useColors } from "../../theme.ts";
import { AvatarPicker } from "../botEditor/BotForm.tsx";
import { PickRow } from "./BotPick.tsx";

/** Above this many bots the list gets a search field and scrolls on its own, as on web. */
const LONG_LIST = 8;
/** Seven and a half rows, so it's plain there are more. */
const LIST_HEIGHT = 390;

export function NewGroupScreen() {
  const { params } = useRoute<RouteProp<RootStackParams, "NewGroup">>();
  return <GroupForm group={null} initial={params?.memberIds ?? []} draft={params?.draft ?? ""} />;
}

export function GroupSettingsScreen() {
  const navigation = useNavigation();
  const { params } = useRoute<RouteProp<RootStackParams, "GroupSettings">>();
  const group = useGroups((s) => s.groups[params.groupId]);
  // Deleted on another device: close.
  useEffect(() => {
    if (!group && navigation.canGoBack()) navigation.goBack();
  }, [group, navigation]);
  if (!group) return <View className="flex-1 bg-panel" />;
  return (
    <GroupForm group={group} initial={group.memberIds} draft="" rename={params.rename === true} />
  );
}

/**
 * New group chat, or an existing one's name, bots, purpose and avatar (web's GroupDialog as an iOS
 * sheet, laid out like Create bot). Creating opens the new chat.
 */
function GroupForm({
  group,
  initial,
  draft,
  rename = false,
}: {
  group: Group | null;
  initial: ReadonlyArray<string>;
  /** What the new group's composer starts with. */
  draft: string;
  rename?: boolean;
}) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const botMap = useActivity((s) => s.bots);
  const bots = useMemo(
    () => Object.values(botMap).sort((a, b) => a.name.localeCompare(b.name)),
    [botMap],
  );
  const [memberIds, setMemberIds] = useState(initial);
  const [name, setName] = useState(group?.name ?? "");
  const [description, setDescription] = useState(group?.description ?? "");
  const [avatar, setAvatar] = useState<Avatar | null>(group?.avatar ?? null);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const members = memberIds.flatMap((id) => botMap[id] ?? []);
  const full = members.length >= MAX_GROUP_BOTS;
  const valid = members.length > 0;
  const toggle = (id: string) =>
    setMemberIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : full ? ids : [...ids, id],
    );
  const q = query.trim().toLowerCase();
  const shown = q ? bots.filter((b) => b.name.toLowerCase().includes(q)) : bots;
  const long = bots.length > LONG_LIST;

  const submit = async () => {
    if (saving || !valid) return;
    setSaving(true);
    setError(null);
    const input = {
      name: name.trim(),
      description: description.trim(),
      avatar,
      memberIds: members.map((b) => b.id),
    };
    try {
      if (group) {
        await updateGroup(group, input);
        navigation.goBack();
      } else {
        // Opens the new chat, which takes this sheet's place.
        const created = await createGroup(input);
        if (draft) setDraft(created.id, draft);
      }
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  };

  const rows = shown.map((bot) => (
    <PickRow
      key={bot.id}
      bot={bot}
      picked={memberIds.includes(bot.id)}
      disabled={full && !memberIds.includes(bot.id)}
      onToggle={() => toggle(bot.id)}
    />
  ));

  return (
    <View className="flex-1 bg-panel">
      <View className="h-14 flex-row items-center px-2">
        <Pressable
          accessibilityRole="button"
          onPress={() => navigation.goBack()}
          className="h-10 min-w-[72px] justify-center rounded-xl px-2.5 active:bg-pressed"
        >
          <Text className="text-[16px]" maxFontSizeMultiplier={BAR_TEXT_GROWS}>
            Cancel
          </Text>
        </Pressable>
        <Text
          className="flex-1 text-center text-[17px] font-medium"
          numberOfLines={1}
          maxFontSizeMultiplier={BAR_TEXT_GROWS}
        >
          {group ? "Group settings" : "New group chat"}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={group ? "Save" : "Create group chat"}
          accessibilityState={{ disabled: !valid || saving, busy: saving }}
          disabled={!valid || saving}
          onPress={() => void submit()}
          className="h-10 min-w-[72px] items-end justify-center rounded-xl px-2.5 active:bg-pressed"
        >
          {saving ? (
            <Spinner />
          ) : (
            <Text
              className={cx("text-[16px] font-semibold", !valid && "text-ink-30")}
              maxFontSizeMultiplier={BAR_TEXT_GROWS}
            >
              {group ? "Save" : "Create"}
            </Text>
          )}
        </Pressable>
      </View>
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentContainerClassName="gap-4 px-5 pt-1"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {error ? (
          <Text
            accessibilityRole="alert"
            className="rounded-xl bg-red-soft px-3.5 py-2.5 text-[15px] text-red"
          >
            {error}
          </Text>
        ) : null}
        <View className="items-center gap-3 pt-1">
          {avatar ? (
            <BlobAvatar avatar={avatar} size={96} state="idle" seed="group" />
          ) : (
            <AvatarCluster members={members} size={96} />
          )}
          <View className="flex-row gap-1.5">
            <Button
              size="sm"
              variant="tonal"
              onPress={() => {
                if (!avatar) setAvatar({ shape: "orbit", color: "blue" });
                setPicking(!picking || !avatar);
              }}
            >
              {picking && avatar ? "Done" : "Change avatar"}
            </Button>
            {avatar ? (
              <Button
                size="sm"
                variant="ghost"
                onPress={() => {
                  setAvatar(null);
                  setPicking(false);
                }}
              >
                Use the bots' avatars
              </Button>
            ) : null}
          </View>
        </View>
        {picking && avatar ? <AvatarPicker value={avatar} onChange={setAvatar} /> : null}
        <Field label="Name">
          <TextField
            accessibilityLabel="Name"
            maxLength={60}
            value={name}
            onChangeText={setName}
            placeholder={nameList(members.map((b) => b.name)) || "Optional"}
            autoComplete="off"
            autoCorrect={false}
            autoFocus={rename}
            returnKeyType="done"
          />
        </Field>
        <View accessibilityLabel="Bots" className="gap-1.5">
          <View className="flex-row items-baseline justify-between px-3.5">
            <Text className="text-[14px] text-ink-60">Bots</Text>
            <Text className={cx("text-[14px]", full ? "text-ink-60" : "text-ink-40")}>
              {full ? `${MAX_GROUP_BOTS} is the most` : `${members.length} picked`}
            </Text>
          </View>
          <View className={cx(CARD, "p-1")}>
            {long ? (
              <View className="h-11 flex-row items-center gap-2.5 px-3">
                <Search size={17} color={colors.ink40} strokeWidth={1.6} />
                <TextInput
                  maxFontSizeMultiplier={TEXT_GROWS}
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search bots"
                  placeholderTextColor={colors.ink40}
                  selectionColor={colors.focus}
                  accessibilityLabel="Search bots"
                  autoCorrect={false}
                  returnKeyType="search"
                  className="h-full flex-1 text-[16px] text-ink"
                />
              </View>
            ) : null}
            {long ? (
              <ScrollView
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
                style={{ maxHeight: LIST_HEIGHT }}
              >
                {rows}
              </ScrollView>
            ) : (
              rows
            )}
            {shown.length === 0 ? (
              <Text className="px-2.5 py-3 text-[15px] text-ink-60">
                {q ? "No bot by that name." : "You have no bots yet."}
              </Text>
            ) : null}
            {bots.length < 2 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => navigate("CreateBot")}
                className="min-h-[52px] flex-row items-center gap-3 rounded-xl px-2.5 active:bg-pressed"
              >
                <View className="size-8 items-center justify-center">
                  <Icon icon={Plus} size={18} />
                </View>
                <Text className="flex-1 text-[15px] text-ink-60">
                  Create more bots to add them here
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        <Field label="What it's for" hint="Optional. Its bots read this.">
          <TextField
            accessibilityLabel="What it's for"
            multiline
            textAlignVertical="top"
            scrollEnabled={false}
            maxLength={2000}
            className="min-h-[84px] leading-[22px]"
            value={description}
            onChangeText={setDescription}
            placeholder="Planning the trip: ideas, prices and bookings."
          />
        </Field>
        <Text className="px-3.5 text-[13px] leading-[18px] text-ink-40">
          Every bot reads each message and answers when it has something to add, so group chats use
          more of your usage.
        </Text>
      </ScrollView>
    </View>
  );
}
