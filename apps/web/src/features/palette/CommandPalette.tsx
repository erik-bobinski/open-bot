import {
  Bot as BotIcon,
  KeyRound,
  LayoutGrid,
  Monitor,
  Plus,
  Search,
  Settings,
  Shield,
  UsersRound,
} from "lucide-react";
import { useLayoutEffect, useState, type ComponentType } from "react";

import type { Group } from "@open-bot/contracts";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { GroupAvatar } from "../../components/GroupAvatar.tsx";
import { cx, Dialog } from "../../components/ui.tsx";
import { errorText, openRow } from "@open-bot/client/state/actions";
import { groupTitle, useGroups } from "@open-bot/client/state/groups";
import { useActivity } from "@open-bot/client/state/activity";
import { rosterRows, usePinned } from "@open-bot/client/state/roster";
import { matches, openHit, useMessageSearch } from "@open-bot/client/state/search";
import { shortTime } from "@open-bot/client/lib/time";
import { toast } from "@open-bot/client/state/toast";
import {
  openNewGroup,
  openSettings,
  setAppsOpen,
  setComputerOpen,
  setCreateBotOpen,
  setPaletteOpen,
  useUi,
} from "../../state/ui.ts";
import { filterPalette } from "./filter.ts";

type Section = "Chats" | "Actions" | "Messages";
const sections: readonly Section[] = ["Chats", "Actions", "Messages"];

interface Entry {
  id: string;
  group: Section;
  title: string;
  preview?: string;
  keywords?: string;
  icon: ComponentType<{ className?: string }>;
  avatar?: Parameters<typeof BlobAvatar>[0]["avatar"] | undefined;
  chat?: Group | undefined;
  /** A message that was found: when it's from. */
  at?: number;
  run: () => void | Promise<void>;
}

export function CommandPaletteHost() {
  return useUi((s) => s.paletteOpen) ? <CommandPalette /> : null;
}

function CommandPalette() {
  const bots = useActivity((s) => s.bots);
  const threads = useActivity((s) => s.threads);
  const groupChats = useGroups();
  const pinned = usePinned((s) => s.ids);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const entries: Entry[] = [
    ...rosterRows(
      Object.values(bots),
      Object.values(threads),
      Object.values(groupChats.groups),
      pinned,
    ).map((row): Entry =>
      row.group
        ? {
            id: `group-${row.id}`,
            group: "Chats",
            title: groupTitle(row.group, bots),
            // Found by its bots' names too.
            keywords: row.group.memberIds.map((id) => bots[id]?.name ?? "").join(" "),
            preview: "Group chat",
            icon: UsersRound,
            chat: row.group,
            run: () => openRow(row),
          }
        : {
            id: `bot-${row.id}`,
            group: "Chats",
            title: row.bot.name,
            icon: BotIcon,
            avatar: row.bot.avatar,
            run: () => openRow(row),
          },
    ),
    {
      id: "create",
      group: "Actions",
      title: "New bot",
      icon: Plus,
      run: () => setCreateBotOpen(true),
    },
    ...(groupChats.ready
      ? [
          {
            id: "create-group",
            group: "Actions",
            title: "New group chat",
            icon: UsersRound,
            run: () => openNewGroup(),
          } satisfies Entry,
        ]
      : []),
    {
      id: "settings",
      group: "Actions",
      title: "Settings",
      icon: Settings,
      run: () => openSettings(),
    },
    {
      id: "apps",
      group: "Actions",
      title: "Connect apps",
      icon: LayoutGrid,
      run: () => setAppsOpen(true),
    },
    {
      id: "permissions",
      group: "Actions",
      title: "Permission rules",
      icon: Shield,
      run: () => openSettings("permissions"),
    },
    {
      id: "vault",
      group: "Actions",
      title: "Vault",
      icon: KeyRound,
      run: () => openSettings("vault"),
    },
    {
      id: "computer",
      group: "Actions",
      title: "Open computer",
      icon: Monitor,
      run: () => setComputerOpen(true),
    },
  ];
  const messages = useMessageSearch(query).flatMap((hit): Entry[] => {
    const chat = groupChats.groups[hit.threadId];
    const bot = bots[threads[hit.threadId]?.botId ?? ""];
    if (!chat && !bot) return [];
    // In a chat with one bot, only "You" needs saying.
    const by =
      hit.botId === undefined
        ? "You"
        : chat || hit.botId !== bot?.id
          ? bots[hit.botId]?.name
          : null;
    return [
      {
        id: `message-${hit.threadId}-${hit.itemId}`,
        group: "Messages",
        title: chat ? groupTitle(chat, bots) : bot!.name,
        preview: by ? `${by}: ${hit.text}` : hit.text,
        icon: BotIcon,
        avatar: bot?.avatar,
        chat,
        at: hit.at,
        run: () => openHit(hit),
      },
    ];
  });
  const filtered = [...filterPalette(entries, query), ...messages];
  const active = filtered[Math.min(index, filtered.length - 1)];
  useLayoutEffect(() => {
    if (active) document.getElementById(active.id)?.scrollIntoView({ block: "nearest" });
  }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (entry: Entry) => {
    setPaletteOpen(false);
    void Promise.resolve()
      .then(entry.run)
      .catch((e: unknown) => toast(errorText(e)));
  };

  return (
    <Dialog
      title="Search Open Bot"
      bare
      // The palette hangs from near the top, so the list grows downward as you type.
      className="sm:mt-[9vh] sm:max-w-[560px] sm:self-start"
      onClose={() => setPaletteOpen(false)}
    >
      <div className="flex h-[52px] items-center gap-2.5 pr-2.5 pl-5">
        <Search className="pointer-events-none size-4 shrink-0 text-ink-40 [stroke-width:1.5]" />
        <input
          data-autofocus
          autoComplete="off"
          aria-label="Search chats, messages and actions"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded
          aria-controls="palette-results"
          aria-activedescendant={active?.id}
          value={query}
          placeholder="Search chats and messages"
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !filtered.length) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const current = Math.min(index, filtered.length - 1);
              setIndex(
                (current + (e.key === "ArrowDown" ? 1 : -1) + filtered.length) % filtered.length,
              );
            } else if (e.key === "Enter" && active) {
              e.preventDefault();
              select(active);
            }
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] leading-[22px] text-ink outline-none placeholder:text-ink-40 focus-visible:outline-none"
        />
      </div>
      <div
        id="palette-results"
        role="listbox"
        aria-label="Results"
        className="max-h-[min(588px,62dvh)] overflow-y-auto px-2 pb-2"
      >
        {sections.map((group) => {
          const section = filtered.filter((entry) => entry.group === group);
          if (!section.length) return null;
          return (
            <div key={group} role="group" aria-label={group}>
              <div className="flex h-8 items-end pb-1 pl-2 text-[13px] leading-[18px] text-ink-40">
                {group}
              </div>
              {section.map((entry) => (
                <div
                  id={entry.id}
                  key={entry.id}
                  role="option"
                  aria-selected={active?.id === entry.id}
                  onMouseMove={() => setIndex(filtered.indexOf(entry))}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => select(entry)}
                  className={cx(
                    "avatar-host flex min-h-12 cursor-pointer items-center gap-2 rounded-[14px] p-2",
                    active?.id === entry.id && "bg-selected",
                  )}
                >
                  {entry.avatar ? (
                    <BlobAvatar avatar={entry.avatar} size={32} state="idle" />
                  ) : entry.chat ? (
                    <GroupAvatar group={entry.chat} size={32} />
                  ) : (
                    <span className="grid size-8 shrink-0 place-items-center">
                      <entry.icon className="size-4 text-ink-60 [stroke-width:1.5]" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1 text-[14px] leading-[20px]">
                    <div className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium">{entry.title}</span>
                      {entry.at === undefined ? null : (
                        <span className="shrink-0 text-[13px] text-ink-40">
                          {shortTime(entry.at)}
                        </span>
                      )}
                    </div>
                    {entry.preview ? (
                      <div className="truncate text-ink-60">
                        {entry.at === undefined
                          ? entry.preview
                          : matches(entry.preview, query).map((run, i) =>
                              run.match ? (
                                <b key={i} className="font-medium text-ink">
                                  {run.text}
                                </b>
                              ) : (
                                run.text
                              ),
                            )}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
        {!filtered.length ? (
          <p className="px-3 py-5 text-[14px] leading-[20px] text-ink-60">
            Nothing matches “{query.trim()}”.
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
