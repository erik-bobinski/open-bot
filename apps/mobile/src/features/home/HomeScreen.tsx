import type { Bot, Group, Thread } from "@open-bot/contracts";
import { markdownPreview } from "@open-bot/client/lib/preview";
import { shortTime } from "@open-bot/client/lib/time";
import { deleteBot, errorText, openBot } from "@open-bot/client/state/actions";
import { sortThreads, useActivity } from "@open-bot/client/state/activity";
import {
  isUnread,
  markSeen,
  markUnread,
  toggleMuted,
  useMuted,
  useSeen,
} from "@open-bot/client/state/attention";
import { useDrafts } from "@open-bot/client/state/drafts";
import { groupLine, groupTitle, useGroups } from "@open-bot/client/state/groups";
import { usePhraseStep } from "@open-bot/client/state/phrases";
import {
  type RosterRow,
  rosterRows,
  setUnreadOnly,
  togglePin,
  unreadRows,
  useBotOrder,
  usePinned,
  useUnreadOnly,
} from "@open-bot/client/state/roster";
import { type Found, matches, openHit, useMessageSearch } from "@open-bot/client/state/search";
import { useThreadViews } from "@open-bot/client/state/threads";
import { toast } from "@open-bot/client/state/toast";
import { rowStatusLine, turnStartedAt } from "@open-bot/client/state/transcript";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  BellOff,
  ListFilter,
  Mail,
  MailOpen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Trash2,
  UserRound,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react-native";
import {
  memo,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type Ref,
} from "react";
import { FlatList, Pressable, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useShallow } from "zustand/react/shallow";

import { AgentReadiness } from "../../components/AgentReadiness.tsx";
import { BlobAvatar, blobStateFor } from "../../components/BlobAvatar.tsx";
import { GroupAvatar } from "../../components/GroupAvatar.tsx";
import { Menu } from "../../components/Menu.tsx";
import {
  afterKeyboardHides,
  Button,
  ConfirmSheet,
  cx,
  Icon,
  type MenuItem,
  Text,
  TEXT_GROWS,
} from "../../components/ui.tsx";
import { leaveBot, navigate, openThread, useShown } from "../../navigation.ts";
import { blend, useColors } from "../../theme.ts";
import { Sideways } from "../chat/swipes.tsx";
import { DeleteGroupSheet } from "../groups/DeleteGroupSheet.tsx";
import { RearrangeSheet } from "./RearrangeSheet.tsx";

/**
 * The roster (web's Sidebar), beside the chat as a drawer: a profile
 * button (opens Settings) with search and "+" on the right, pinned chats as a row of big avatars,
 * then the rest, bots and group chats together, most recently active first. Long-press one for
 * its actions.
 */
export function HomeScreen() {
  const { bots, threads, ready } = useActivity(
    useShallow((s) => ({ bots: s.bots, threads: s.threads, ready: s.ready })),
  );
  const groups = useGroups((s) => s.groups);
  const pinned = usePinned((s) => s.ids);
  const seen = useSeen((s) => s.seen);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<RosterRow>>(null);

  const byBot = useMemo(() => {
    const map = new Map<string, Thread[]>();
    for (const t of Object.values(threads)) {
      const list = map.get(t.botId) ?? [];
      list.push(t);
      map.set(t.botId, list);
    }
    for (const [k, v] of map) map.set(k, sortThreads(v));
    return map;
  }, [threads]);

  const order = useBotOrder((s) => s.ids);
  const [rearranging, setRearranging] = useState<string | null>(null);
  const query = search.trim().toLowerCase();
  // Pinned chats up top as big avatars, the rest in the list (both in the order you arranged
  // them, else most recently active first). Searching lists every match.
  const only = useUnreadOnly((s) => s.on);
  const { pinnedRows, rows, hidden } = useMemo(() => {
    const all = rosterRows(
      Object.values(bots),
      Object.values(threads),
      Object.values(groups),
      pinned,
      order,
    );
    // A group is found by its bots' names too.
    const words = (row: RosterRow) =>
      row.group
        ? [groupTitle(row.group, bots), ...row.group.memberIds.map((id) => bots[id]?.name ?? "")]
        : [row.bot.name];
    // A search is for something in particular: in all of them.
    if (query)
      return {
        pinnedRows: [],
        rows: all.filter((row) => words(row).some((w) => w.toLowerCase().includes(query))),
        hidden: 0,
      };
    const unread = (row: RosterRow) =>
      (row.group ? [row.group] : (byBot.get(row.id) ?? [])).some((t) => isUnread(t, seen));
    const shown = unreadRows(all, unread, only);
    return {
      pinnedRows: shown.rows.filter((row) => pinned.includes(row.id)),
      rows: shown.rows.filter((row) => !pinned.includes(row.id)),
      hidden: shown.hidden,
    };
  }, [bots, byBot, threads, groups, only, pinned, order, query, seen]);

  const found = useMessageSearch(query);

  const unreadIndexes = useMemo(
    () =>
      rows
        .map((row, i) =>
          (row.group ? [row.group] : (byBot.get(row.id) ?? [])).some((t) => isUnread(t, seen))
            ? i
            : -1,
        )
        .filter((i) => i >= 0),
    [rows, byBot, seen],
  );
  const [visible, setVisible] = useState<{ first: number; last: number } | null>(null);
  const [onViewable] = useState(
    () =>
      ({
        viewableItems,
      }: {
        viewableItems: ReadonlyArray<{ index?: number | null | undefined }>;
      }) => {
        const idx = viewableItems.map((v) => v.index ?? 0);
        setVisible(idx.length ? { first: Math.min(...idx), last: Math.max(...idx) } : null);
      },
  );
  const below = visible ? unreadIndexes.find((i) => i > visible.last) : undefined;
  const above = visible ? unreadIndexes.findLast((i) => i < visible.first) : undefined;
  const jumpTo = below ?? above;

  const empty = ready && Object.keys(bots).length + Object.keys(groups).length === 0;
  const closeSearch = () => {
    setSearch("");
    setSearching(false);
  };

  return (
    <View className="flex-1 bg-sidebar" style={{ paddingTop: insets.top }}>
      {searching ? (
        <SearchBar value={search} onChange={setSearch} onCancel={closeSearch} />
      ) : (
        <View className="h-14 flex-row items-center gap-2.5 pr-3 pl-4">
          <ProfileButton />
          <View className="flex-1" />
          {empty ? null : (
            <>
              <CircleButton label="Search" icon={Search} onPress={() => setSearching(true)} />
              <FilterButton />
            </>
          )}
          <NewButton />
        </View>
      )}

      <View className="min-h-0 flex-1">
        {!ready ? (
          <RowSkeletons />
        ) : empty ? (
          <FirstBot />
        ) : (
          <FlatList
            ref={listRef}
            data={rows}
            keyExtractor={(row) => row.id}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerClassName="px-2"
            contentContainerStyle={{ paddingBottom: insets.bottom + 12 }}
            onViewableItemsChanged={onViewable}
            viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
            ListHeaderComponent={
              <>
                {only && !query ? <Hiding count={hidden} /> : null}
                {pinnedRows.length > 0 ? (
                  <PinnedRow rows={pinnedRows} byBot={byBot} onRearrange={setRearranging} />
                ) : null}
              </>
            }
            renderItem={({ item }) => (
              <EntryFor
                row={item}
                threads={byBot.get(item.id) ?? NO_THREADS}
                look="row"
                onRearrange={query || rows.length < 2 ? undefined : setRearranging}
              />
            )}
            ListFooterComponent={
              found.length ? (
                <>
                  <Text
                    accessibilityRole="header"
                    className="px-2.5 pt-4 pb-1 text-[14px] leading-5 text-ink-40"
                  >
                    Messages
                  </Text>
                  {found.map((message) => (
                    <FoundRow
                      key={`${message.hit.threadId}:${message.hit.itemId}`}
                      {...message}
                      query={query}
                    />
                  ))}
                </>
              ) : undefined
            }
            ListEmptyComponent={
              query && !found.length ? (
                <Text className="px-3 py-6 text-center text-[15px] text-ink-60">
                  Nothing matches “{search.trim()}”.
                </Text>
              ) : only && !query && pinnedRows.length === 0 ? (
                <Text className="px-3 py-6 text-center text-[15px] text-ink-60">
                  Nothing unread.
                </Text>
              ) : undefined
            }
          />
        )}
        {jumpTo !== undefined ? (
          <Animated.View
            entering={FadeIn.duration(150)}
            exiting={FadeOut.duration(120)}
            className={cx(
              "absolute inset-x-0 items-center",
              below !== undefined ? "bottom-2" : "top-1",
            )}
            style={below !== undefined ? { bottom: insets.bottom + 8 } : undefined}
            pointerEvents="box-none"
          >
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                listRef.current?.scrollToIndex({ index: jumpTo, viewPosition: 0.5, animated: true })
              }
              className="h-8 flex-row items-center gap-1 rounded-full bg-blue pr-3 pl-2 shadow-md"
            >
              <Icon
                icon={below !== undefined ? ArrowDown : ArrowUp}
                size={15}
                color="#fff"
                strokeWidth={2}
              />
              <Text className="text-[14px] font-medium text-white">More unreads</Text>
            </Pressable>
          </Animated.View>
        ) : null}
      </View>
      <RearrangeSheet rowId={rearranging} onClose={() => setRearranging(null)} />
    </View>
  );
}

/**
 * Top left, where an account would be. There's no account here (the gateway is yours and
 * pairing is the only sign-in), so it's a plain avatar that opens Settings.
 */
function ProfileButton() {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Settings"
      hitSlop={6}
      onPress={() => navigate("Settings")}
      className="size-10 items-center justify-center overflow-hidden rounded-full bg-field active:opacity-70"
    >
      <UserRound size={22} color={colors.ink60} strokeWidth={1.7} />
    </Pressable>
  );
}

function CircleButton({
  label,
  icon,
  onPress,
  on = false,
  ref,
}: {
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  /** It's doing something right now. */
  on?: boolean;
  ref?: Ref<ComponentRef<typeof View>>;
}) {
  const colors = useColors();
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      onPress={onPress}
      className={cx(
        "size-10 items-center justify-center rounded-full",
        on
          ? "bg-accent active:opacity-85"
          : "border border-line bg-elevated active:bg-elevated-hover",
      )}
    >
      <Icon icon={icon} size={20} strokeWidth={1.7} color={on ? "#ffffff" : colors.icon} />
    </Pressable>
  );
}

/** "+": a new bot, or once groups are around, a menu with both. */
function NewButton() {
  const canGroup = useGroups((s) => s.ready);
  const [menu, setMenu] = useState(false);
  const at = useRef<ComponentRef<typeof View>>(null);
  return (
    <>
      <CircleButton
        ref={at}
        label={canGroup ? "New" : "New bot"}
        icon={Plus}
        onPress={() => (canGroup ? setMenu(true) : navigate("CreateBot"))}
      />
      <Menu
        anchor={at}
        visible={menu}
        onClose={() => setMenu(false)}
        items={[
          { key: "bot", label: "New bot", icon: Plus, onPress: () => navigate("CreateBot") },
          {
            key: "group",
            label: "New group chat",
            icon: UsersRound,
            onPress: () => navigate("NewGroup"),
          },
        ]}
      />
    </>
  );
}

/** All chats, or only the ones with something to read. Blue while that leaves any out. */
function FilterButton() {
  const only = useUnreadOnly((s) => s.on);
  const [menu, setMenu] = useState(false);
  const at = useRef<ComponentRef<typeof View>>(null);
  return (
    <>
      <CircleButton
        ref={at}
        label={only ? "Filter: unread only" : "Filter"}
        icon={ListFilter}
        on={only}
        onPress={() => setMenu(true)}
      />
      <Menu
        anchor={at}
        visible={menu}
        onClose={() => setMenu(false)}
        width={200}
        items={[
          { key: "all", label: "All chats", checked: !only, onPress: () => setUnreadOnly(false) },
          { key: "unread", label: "Unread", checked: only, onPress: () => setUnreadOnly(true) },
        ]}
      />
    </>
  );
}

/** Says the list isn't all of it, with the way back. */
function Hiding({ count }: { count: number }) {
  return (
    <View className="flex-row items-center gap-1 py-1 pr-1 pl-2.5">
      <Text className="min-w-0 flex-1 text-[14px] leading-[20px] text-ink-60">
        Unread only{count > 0 ? ` · ${count} hidden` : ""}
      </Text>
      <Pressable
        accessibilityRole="button"
        hitSlop={8}
        onPress={() => setUnreadOnly(false)}
        className="rounded-full px-2.5 py-1 active:bg-pressed"
      >
        <Text className="text-[14px] font-medium text-link">Show all</Text>
      </Pressable>
    </View>
  );
}

/** The search field in place of the header while searching, with iOS's Cancel. */
function SearchBar({
  value,
  onChange,
  onCancel,
}: {
  value: string;
  onChange: (v: string) => void;
  onCancel: () => void;
}) {
  const colors = useColors();
  return (
    <View className="h-14 flex-row items-center gap-2 pr-2 pl-3">
      <View className="h-10 flex-1 flex-row items-center rounded-xl bg-field px-3">
        <Search size={17} color={colors.ink40} strokeWidth={1.6} />
        <TextInput
          maxFontSizeMultiplier={TEXT_GROWS}
          value={value}
          onChangeText={onChange}
          placeholder="Search"
          placeholderTextColor={colors.ink40}
          selectionColor={colors.focus}
          accessibilityLabel="Search chats"
          returnKeyType="search"
          autoCorrect={false}
          autoFocus
          className="h-full flex-1 pl-2 text-[16px] text-ink"
        />
        {value ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={8}
            onPress={() => onChange("")}
            className="size-6 items-center justify-center rounded-full bg-ink-15"
          >
            <X size={13} color={colors.sidebar} strokeWidth={2.4} />
          </Pressable>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        hitSlop={6}
        onPress={onCancel}
        className="h-10 justify-center rounded-xl px-2 active:bg-pressed"
      >
        <Text className="text-[16px]">Cancel</Text>
      </Pressable>
    </View>
  );
}

/** A message the search found: tap it to open its chat there. */
function FoundRow({ hit, bot, group, title, line, query }: Found & { query: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${shortTime(hit.at)}. ${line}`}
      accessibilityHint="Opens the chat at this message"
      onPress={() => openHit(hit)}
      className="flex-row items-center gap-3 rounded-2xl px-2.5 py-2.5 active:bg-pressed"
    >
      {({ pressed }) => (
        <>
          <FoundAvatar bot={bot} group={group} pressed={pressed} />
          <View className="min-w-0 flex-1">
            <View className="flex-row items-baseline gap-2">
              <Text
                className="min-w-0 flex-1 text-[16px] leading-[21px] font-medium"
                numberOfLines={1}
              >
                {title}
              </Text>
              <Text className="text-[14px] leading-[18px] text-ink-40">{shortTime(hit.at)}</Text>
            </View>
            <Text className="mt-0.5 text-[15px] leading-[21px] text-ink-60" numberOfLines={2}>
              {matches(line, query).map((run, i) =>
                run.match ? (
                  <Text key={i} className="text-[15px] leading-[21px] font-medium">
                    {run.text}
                  </Text>
                ) : (
                  run.text
                ),
              )}
            </Text>
          </View>
        </>
      )}
    </Pressable>
  );
}

function FoundAvatar({ bot, group, pressed }: Pick<Found, "bot" | "group"> & { pressed: boolean }) {
  const colors = useColors();
  if (group)
    return (
      <GroupAvatar
        group={group}
        size={44}
        on={pressed ? blend(colors.pressed, colors.sidebar) : colors.sidebar}
      />
    );
  return bot ? <BlobAvatar avatar={bot.avatar} size={44} state="still" seed={bot.id} /> : null;
}

/** `row`: in the list. `tile`: pinned, a big avatar with its name. */
type Look = "row" | "tile";

interface EntryProps {
  readonly look: Look;
  /** Absent while searching, or when there's nothing to swap places with. */
  readonly onRearrange: ((id: string) => void) | undefined;
}

function EntryFor({
  row,
  threads,
  ...props
}: EntryProps & { row: RosterRow; threads: ReadonlyArray<Thread> }) {
  return row.group ? (
    <GroupEntry group={row.group} {...props} />
  ) : (
    <BotEntry bot={row.bot} threads={threads} {...props} />
  );
}

/**
 * Pinned chats: big avatars with their names, centred, scrolling sideways when there are more
 * than fit (the content grows to the row's width, so a short row centres and a long one scrolls).
 */
function PinnedRow({
  rows,
  byBot,
  onRearrange,
}: {
  rows: ReadonlyArray<RosterRow>;
  byBot: Map<string, Thread[]>;
  onRearrange: (id: string) => void;
}) {
  return (
    <Sideways
      contentContainerClassName="grow justify-center gap-1 px-1 pt-1 pb-3"
      accessibilityLabel="Pinned"
    >
      {rows.map((row) => (
        <EntryFor
          key={row.id}
          row={row}
          threads={byBot.get(row.id) ?? NO_THREADS}
          look="tile"
          onRearrange={rows.length > 1 ? onRearrange : undefined}
        />
      ))}
    </Sideways>
  );
}

const NO_THREADS: ReadonlyArray<Thread> = [];

const BotEntry = memo(function BotEntry({
  bot,
  threads,
  ...props
}: EntryProps & { bot: Bot; threads: ReadonlyArray<Thread> }) {
  const seen = useSeen((s) => s.seen);
  const muted = useMuted((s) => s.ids.includes(bot.id));
  const open = useShown((s) => threads.some((t) => t.id === s.threadId));
  const canGroup = useGroups((s) => s.ready);
  // The thread the entry talks about: whoever needs you first, else the latest conversation.
  const focus =
    threads.find((t) => t.status === "waiting") ??
    threads.find((t) => t.status === "running") ??
    threads[0];
  const view = useThreadViews((s) => (focus ? s[focus.id] : undefined));
  const draft = useDrafts((s) => (threads[0] ? s[threads[0].id] : undefined));
  const step = usePhraseStep(focus?.status === "running" ? turnStartedAt(view) : null);
  const status = rowStatusLine(focus, view, step);
  const unread = threads.some((t) => isUnread(t, seen));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const confirmed = useRef(false);
  // Straight over the roster, so closing it comes back here (not to the bot's chat).
  const openDetails = (rename: boolean) =>
    navigate("BotDetails", { botId: bot.id, view: "settings", rename });
  return (
    <>
      <Entry
        {...props}
        id={bot.id}
        name={bot.name}
        avatar={({ size, hopping }) => (
          <BlobAvatar
            avatar={bot.avatar}
            size={size}
            state={blobStateFor(focus?.status)}
            seed={bot.id}
            hopping={hopping}
          />
        )}
        line={
          draft && status.tone === "normal" && focus?.status !== "running"
            ? { text: `Draft: ${markdownPreview(draft) || draft}`, tone: "normal" }
            : status
        }
        busyLine={focus?.status === "running" ? rowStatusLine(focus, view).text : undefined}
        at={focus && focus.lastSeq > 0 ? focus.updatedAt : null}
        unread={unread}
        open={open}
        muted={muted}
        onOpen={() => {
          if (focus) openThread(focus.id);
          else openBot(bot.id).catch((e: unknown) => toast(errorText(e)));
        }}
        onRename={() => openDetails(true)}
        items={[
          {
            key: "settings",
            label: "Bot settings",
            icon: Settings,
            onPress: () => openDetails(false),
          },
          {
            key: "mute",
            label: muted ? "Unmute" : "Mute",
            icon: muted ? Bell : BellOff,
            onPress: () => toggleMuted(bot.id),
          },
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
        ]}
        onDelete={() => setConfirmDelete(true)}
        canMark={focus !== undefined}
        onMark={() => {
          if (unread) for (const thread of threads) markSeen(thread.id, thread.lastSeq);
          else if (focus) markUnread(focus);
        }}
      />
      <ConfirmSheet
        visible={confirmDelete}
        title="Delete this bot?"
        confirmLabel="Delete"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          confirmed.current = true;
          setConfirmDelete(false);
        }}
        // The row goes with the bot: let the sheet finish closing first.
        onDismissed={() => {
          if (!confirmed.current) return;
          confirmed.current = false;
          leaveBot(bot.id);
          deleteBot(bot.id).catch((e: unknown) => toast(errorText(e)));
        }}
      >
        {`This removes ${bot.name} and all of its chats from the gateway.`}
      </ConfirmSheet>
    </>
  );
});

const GroupEntry = memo(function GroupEntry({ group, ...props }: EntryProps & { group: Group }) {
  const seen = useSeen((s) => s.seen);
  const muted = useMuted((s) => s.ids.includes(group.id));
  const open = useShown((s) => s.threadId === group.id);
  const bots = useActivity((s) => s.bots);
  const draft = useDrafts((s) => s[group.id]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const unread = isUnread(group, seen);
  const step = usePhraseStep(group.turns.length ? 0 : null);
  return (
    <>
      <Entry
        {...props}
        id={group.id}
        name={groupTitle(group, bots)}
        avatar={({ size, hopping, on }) => (
          <GroupAvatar group={group} size={size} hopping={hopping} on={on} />
        )}
        line={
          draft && group.turns.length === 0
            ? { text: `Draft: ${markdownPreview(draft) || draft}`, tone: "normal" }
            : groupLine(group, bots, step)
        }
        busyLine={group.turns.length ? groupLine(group, bots).text : undefined}
        at={group.lastSeq > 0 ? group.updatedAt : null}
        unread={unread}
        open={open}
        muted={muted}
        onOpen={() => openThread(group.id)}
        onRename={() => navigate("GroupSettings", { groupId: group.id, rename: true })}
        items={[
          {
            key: "settings",
            label: "Group settings",
            icon: Settings,
            onPress: () => navigate("GroupSettings", { groupId: group.id }),
          },
          {
            key: "mute",
            label: muted ? "Unmute" : "Mute",
            icon: muted ? Bell : BellOff,
            onPress: () => toggleMuted(group.id),
          },
        ]}
        onDelete={() => setConfirmDelete(true)}
        canMark={group.lastSeq > 0}
        onMark={() => (unread ? markSeen(group.id, group.lastSeq) : markUnread(group))}
      />
      <DeleteGroupSheet
        group={group}
        visible={confirmDelete}
        onClose={() => setConfirmDelete(false)}
      />
    </>
  );
});

/** One chat in the roster, however it's drawn: opening it, and its actions on a long press. */
function Entry({
  id,
  name,
  avatar,
  line,
  busyLine,
  at,
  unread,
  open,
  muted = false,
  look,
  onOpen,
  onRename,
  onRearrange,
  items,
  onDelete,
  canMark,
  onMark,
}: EntryProps & {
  id: string;
  name: string;
  /** `on`: the solid colour behind it. */
  avatar: (props: { size: number; hopping: boolean; on: string }) => ReactNode;
  line: { readonly text: string; readonly tone: "normal" | "attention" | "error" };
  /** The line in plain words while it's at work, for screen readers (see LiveText). */
  busyLine: string | undefined;
  /** When something last happened in it. */
  at: number | null;
  unread: boolean;
  /** It's the chat beside the list. */
  open: boolean;
  muted?: boolean;
  onOpen: () => void;
  onRename: () => void;
  /** Its own actions, between the ones every chat has. */
  items: ReadonlyArray<MenuItem>;
  onDelete: () => void;
  canMark: boolean;
  onMark: () => void;
}) {
  const colors = useColors();
  const pinned = usePinned((s) => s.ids.includes(id));
  const [menu, setMenu] = useState(false);
  const held = useRef<ComponentRef<typeof View>>(null);
  const [pressed, setPressed] = useState(false);
  // While searching, the keyboard would be over it.
  const openMenu = () => afterKeyboardHides(() => setMenu(true));
  const on = pressed || menu || open ? blend(colors.pressed, colors.sidebar) : colors.sidebar;
  const tile = look === "tile";
  const shape = tile
    ? "w-[92px] items-center gap-1.5 py-2"
    : "flex-row items-center gap-3 px-2.5 py-2.5";
  /** `under`: the solid color behind it. */
  const inside = (under: string) => (
    <>
      <View>
        {avatar({ size: tile ? 68 : 44, hopping: pressed, on: under })}
        {unread ? <UnreadDot large={tile} muted={muted} on={under} /> : null}
      </View>
      {tile ? (
        <Text className="text-center text-[14px] leading-[18px] text-ink" numberOfLines={1}>
          {name}
        </Text>
      ) : (
        <View className="min-w-0 flex-1">
          <View className="flex-row items-baseline gap-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
              <Text
                className="min-w-0 shrink text-[16px] leading-[21px] font-medium"
                numberOfLines={1}
              >
                {name}
              </Text>
              {muted ? <Icon icon={BellOff} size={13} color={colors.ink40} /> : null}
            </View>
            {at !== null ? (
              <Text className="text-[14px] leading-[18px] text-ink-40">{shortTime(at)}</Text>
            ) : null}
          </View>
          <Text
            className={cx(
              "mt-0.5 text-[15px] leading-[21px]",
              line.tone === "error" ? "text-red" : "text-ink-60",
            )}
            numberOfLines={1}
          >
            {line.text}
          </Text>
        </View>
      )}
    </>
  );
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}${tile ? ", pinned" : ""}. ${busyLine ?? line.text}${unread ? ". Unread" : ""}${muted ? ". Muted" : ""}`}
        accessibilityState={{ selected: open }}
        accessibilityHint="Opens the chat. Long press for actions."
        accessibilityActions={[{ name: "longpress", label: "Actions" }]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === "longpress") openMenu();
        }}
        onPress={onOpen}
        onLongPress={openMenu}
        delayLongPress={350}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        ref={held}
        className={cx("rounded-2xl active:bg-pressed", shape, (menu || open) && "bg-pressed")}
      >
        {inside(on)}
      </Pressable>
      <Menu
        anchor={held}
        visible={menu}
        onClose={() => setMenu(false)}
        lifted={
          <View className={cx("flex-1 rounded-2xl bg-elevated", shape)}>
            {inside(colors.elevated)}
          </View>
        }
        items={[
          { key: "rename", label: "Rename", icon: Pencil, onPress: onRename },
          {
            key: "pin",
            label: pinned ? "Unpin" : "Pin",
            icon: pinned ? PinOff : Pin,
            onPress: () => togglePin(id),
          },
          ...(onRearrange
            ? [
                {
                  key: "rearrange",
                  label: "Rearrange",
                  icon: ArrowUpDown,
                  onPress: () => onRearrange(id),
                },
              ]
            : []),
          ...items,
          {
            key: "delete",
            label: "Delete…",
            icon: Trash2,
            destructive: true,
            divider: true,
            onPress: onDelete,
          },
          {
            key: "unread",
            label: unread ? "Mark as read" : "Mark as unread",
            icon: unread ? MailOpen : Mail,
            divider: true,
            disabled: !canMark,
            onPress: onMark,
          },
        ]}
      />
    </View>
  );
}

/**
 * Blue dot on an avatar's corner, ringed in the colour behind it so it reads on any avatar. Muted
 * chats get a quiet one.
 */
function UnreadDot({ large, muted, on }: { large: boolean; muted: boolean; on: string }) {
  const colors = useColors();
  return (
    <View
      accessibilityLabel="Unread"
      className={cx("absolute -right-0.5 -bottom-0.5 rounded-full", large ? "size-4" : "size-3.5")}
      style={{
        borderWidth: 2,
        borderColor: on,
        backgroundColor: muted ? blend(colors.ink30, on) : colors.blue,
      }}
    />
  );
}

function RowSkeletons() {
  return (
    <View className="gap-0.5 px-2" aria-hidden>
      {[0, 1, 2].map((i) => (
        <View key={i} className="flex-row items-center gap-3 p-2.5">
          <View className="size-11 rounded-xl bg-card" />
          <View className="flex-1 gap-2">
            <View className="h-3.5 w-28 rounded bg-card" />
            <View className="h-3 w-44 rounded bg-card" />
          </View>
        </View>
      ))}
    </View>
  );
}

/** No bots yet: web's "Create your first bot" + which agents the gateway can use. */
function FirstBot() {
  return (
    <FlatList
      data={[] as never[]}
      renderItem={() => null}
      contentContainerClassName="grow items-center justify-center px-6 py-8"
      ListHeaderComponent={
        <View className="w-full max-w-[360px] items-center">
          <BlobAvatar avatar={{ shape: "owl", color: "purple" }} size={96} state="idle" />
          <Text className="mt-5 text-center text-[24px] leading-8 font-medium">
            Create your first bot
          </Text>
          <Text className="mt-2 text-center text-[15px] leading-[21px] text-ink-60">
            A bot is a coworker that runs Codex, Claude or Antigravity on your gateway, and gets on
            with things by itself.
          </Text>
          <Button
            variant="primary"
            size="lg"
            className="mt-5"
            onPress={() => navigate("CreateBot")}
          >
            Create bot
          </Button>
          <View className="mt-6 self-stretch">
            <AgentReadiness />
          </View>
        </View>
      }
    />
  );
}
