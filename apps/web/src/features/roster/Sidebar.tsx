import type { Bot, Group, Thread } from "@open-bot/contracts";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  CircleArrowUp,
  Copy,
  Mail,
  MailOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  LayoutGrid,
  Monitor,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  UsersRound,
  BellOff,
  Bell,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useShallow } from "zustand/react/shallow";

import { BlobAvatar, blobStateFor } from "../../components/BlobAvatar.tsx";
import { GroupAvatar } from "../../components/GroupAvatar.tsx";
import { Menu, type MenuAnchor, type MenuEntry } from "../../components/Menu.tsx";
import { cx, ICON, IconButton, isMac, shortcut, Button } from "../../components/ui.tsx";
import { duplicateBot, errorText, openBot } from "@open-bot/client/state/actions";
import { sortThreads, useActivity } from "@open-bot/client/state/activity";
import {
  isUnread,
  markSeen,
  markUnread,
  toggleMuted,
  useMuted,
  useSeen,
} from "@open-bot/client/state/attention";
import { groupLine, groupTitle, useGroups } from "@open-bot/client/state/groups";
import { useDrafts } from "@open-bot/client/state/drafts";
import { markdownPreview } from "@open-bot/client/lib/preview";
import {
  moveBot,
  type RosterRow,
  rosterRows,
  togglePin,
  useBotOrder,
  usePinned,
} from "@open-bot/client/state/roster";
import { DeleteBotDialog } from "../botEditor/DeleteBotDialog.tsx";
import { DeleteGroupDialog } from "../groups/GroupDetails.tsx";
import { dropIndex, groupBounds, shiftFor } from "./reorder.ts";
import { openThread } from "../../state/ui.ts";
import { installUpdate, useDesktopApp } from "../../state/desktopApp.ts";
import { usePhraseStep } from "@open-bot/client/state/phrases";
import { useThreadViews } from "@open-bot/client/state/threads";
import { toast } from "@open-bot/client/state/toast";
import { useConnection } from "@open-bot/client/state/connection";
import { rowStatusLine, turnStartedAt } from "@open-bot/client/state/transcript";
import {
  setPaletteOpen,
  openBotPage,
  openGroupSettings,
  openNewGroup,
  openSettings,
  setAppsOpen,
  setComputerOpen,
  setCreateBotOpen,
  setSidebarMode,
  useUi,
} from "../../state/ui.ts";

/** Shift+N, except in a browser, where that opens a private window. */
const groupKey = () => (window.openBot ? "N" : "G");

/** Room for the macOS traffic lights when the desktop shell hides the title bar. */
const macChrome = (): boolean => {
  try {
    return window.openBot?.platform === "darwin";
  } catch {
    return false;
  }
};

export function Sidebar({ compact = false }: { compact?: boolean }) {
  const { bots, threads, ready } = useActivity(
    useShallow((s) => ({ bots: s.bots, threads: s.threads, ready: s.ready })),
  );
  const pinned = usePinned((s) => s.ids);
  const view = useUi((s) => s.view);
  const groupMap = useGroups((s) => s.groups);
  const selectedId =
    view.kind === "thread"
      ? (threads[view.threadId]?.botId ?? view.threadId)
      : view.kind === "bot"
        ? view.botId
        : null;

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

  // Pinned first, then the order the user dragged the rows into; until they first do, most
  // recently active first (the roster is a messenger, not an address book).
  const order = useBotOrder((s) => s.ids);
  const rows = useMemo(
    () =>
      rosterRows(
        Object.values(bots),
        Object.values(threads),
        Object.values(groupMap),
        pinned,
        order,
      ),
    [bots, threads, groupMap, pinned, order],
  );

  const { isPinned, groups } = useMemo(() => {
    const pin = new Set(pinned);
    const isPinned = rows.map((b) => pin.has(b.id));
    return { isPinned, groups: rows.map((_, i) => groupBounds(isPinned, i)) };
  }, [rows, pinned]);
  // Pinned bots sit above the list as big tiles (not in the rail).
  const tiles = compact ? 0 : isPinned.filter(Boolean).length;

  // Latest rows for the stable callbacks below (BotRow is memoized; a fresh closure per render
  // would re-render every row). `offset`: rows shown as tiles, ahead of the draggable list.
  const latest = useRef({ rows, isPinned, offset: tiles });
  useLayoutEffect(() => {
    latest.current = { rows, isPinned, offset: tiles };
  }, [rows, isPinned, tiles]);
  const move = useCallback((botId: string, by: -1 | 1) => {
    const { rows, isPinned } = latest.current;
    const index = rows.findIndex((b) => b.id === botId);
    if (index < 0) return;
    const { start, end } = groupBounds(isPinned, index);
    const ids = rows.map((b) => b.id);
    moveBot(ids, ids.slice(start, end), botId, index - start + by);
  }, []);

  const listRef = useRef<HTMLDivElement>(null);
  const { drag, onPointerDown } = useRowDrag(listRef, latest);

  return (
    <nav aria-label="Chats" className="flex h-full min-h-0 w-full flex-col bg-sidebar">
      <TopRow compact={compact} />

      <div className="relative min-h-0 flex-1">
        <div
          ref={listRef}
          className={cx("h-full overflow-y-auto pb-3", compact ? "rail-fade" : "px-3 pt-1")}
        >
          {!ready ? (
            <RowSkeletons compact={compact} />
          ) : rows.length === 0 ? (
            compact ? null : (
              <EmptyRoster />
            )
          ) : (
            <>
              {tiles > 0 ? (
                <ul aria-label="Pinned" className="mb-3 flex flex-wrap justify-center gap-2">
                  {rows.slice(0, tiles).map((row, i) => {
                    const { start, end } = groups[i] ?? { start: i, end: i + 1 };
                    return (
                      <li key={row.id} data-bot-id={row.id} className="w-[96px]">
                        <RowFor
                          row={row}
                          threads={byBot.get(row.id) ?? NO_THREADS}
                          selected={row.id === selectedId}
                          look="tile"
                          groupIndex={i - start}
                          groupSize={end - start}
                          onMove={move}
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              <ul
                onPointerDown={onPointerDown}
                className={cx(
                  "flex flex-col gap-1",
                  // Centered while the rail's edge is being dragged out.
                  compact && "items-center",
                  drag && "cursor-grabbing select-none [&_*]:cursor-grabbing",
                )}
              >
                {rows.slice(tiles).map((row, j) => {
                  const i = j + tiles;
                  const { start, end } = groups[i] ?? { start: i, end: i + 1 };
                  const held = drag?.id === row.id;
                  let style: CSSProperties | undefined;
                  if (held) style = { transform: `translateY(${drag.dy}px) scale(1.02)` };
                  else if (drag && i >= drag.start && i < drag.end) {
                    const shift = shiftFor(i - drag.start, drag.from, drag.to, drag.size);
                    if (shift) style = { transform: `translateY(${shift}px)` };
                  }
                  return (
                    <li
                      key={row.id}
                      data-bot-id={row.id}
                      style={style}
                      className={cx(
                        "relative rounded-xl",
                        // The rail: a hairline between the pinned ones and the rest.
                        compact &&
                          isPinned[i - 1] &&
                          !isPinned[i] &&
                          "mt-[17px] before:absolute before:inset-x-0 before:-top-[11px] before:h-px before:bg-line-strong",
                        // Only animate while a drag is on: when it ends the rows jump to their new
                        // DOM order and the transforms must drop in the same frame.
                        drag && !held && "transition-transform duration-150 ease-out",
                        held && "z-10 bg-sidebar shadow-pop",
                      )}
                    >
                      <RowFor
                        row={row}
                        threads={byBot.get(row.id) ?? NO_THREADS}
                        selected={row.id === selectedId}
                        look={compact ? "rail" : "row"}
                        groupIndex={i - start}
                        groupSize={end - start}
                        onMove={move}
                      />
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
        <MoreUnreads listRef={listRef} deps={[rows, compact]} />
      </div>

      {compact ? null : <UpdateButton />}
      <Footer compact={compact} />
    </nav>
  );
}

const NO_THREADS: ReadonlyArray<Thread> = [];

/** A row being dragged: which bot, its group's rows [start, end), and where it would land. */
interface RowDrag {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  /** Its index in the group when picked up, and the index it would drop at (moveBot's). */
  readonly from: number;
  readonly to: number;
  /** How far it has moved from its slot, and the height of one row slot (row plus gap). */
  readonly dy: number;
  readonly size: number;
}

const HOLD_MS = 250;
const SLOP_PX = 5;
const EDGE_PX = 32;

/**
 * Click and drag a row with a mouse or pen to move it within its group (pinned or not): it's
 * picked up once the pointer moves a few pixels, or after a short hold. A click without moving
 * still opens the bot. Touch is left alone: on a touch screen dragging is how you scroll.
 */
function useRowDrag(
  listRef: RefObject<HTMLDivElement | null>,
  latest: RefObject<{ rows: readonly RosterRow[]; isPinned: readonly boolean[]; offset: number }>,
) {
  const [drag, setDrag] = useState<RowDrag | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const onPointerDown = (e: ReactPointerEvent<HTMLUListElement>) => {
    if (e.pointerType === "touch" || e.button !== 0) return;
    // Modified clicks are ctrl-click (the macOS context menu) and friends, not a hold.
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const item = (e.target as Element)
      .closest("[data-drag-handle]")
      ?.closest<HTMLLIElement>("li[data-bot-id]");
    const list = listRef.current;
    if (!item || !list) return;
    const { rows, isPinned, offset } = latest.current;
    // The list holds the rows after the pinned tiles: pad so indices line up with `rows`.
    const items = [
      ...Array<HTMLElement | null>(offset).fill(null),
      ...([...e.currentTarget.children] as HTMLElement[]),
    ];
    if (items.indexOf(item) < offset) return;
    const index = items.indexOf(item);
    const bot = rows[index];
    if (!bot) return;
    const { start, end } = groupBounds(isPinned, index);
    if (end - start < 2) return; // nowhere to move to
    // What the user saw when they picked the row up; the drop rearranges that.
    const roster = rows.map((b) => b.id);
    const group = roster.slice(start, end);
    const from = index - start;
    const gap = parseFloat(getComputedStyle(e.currentTarget).rowGap) || 0;

    stop.current?.();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let y = y0;
    let phase: "holding" | "dragging" | "cancelled" = "holding";
    let scroll0 = 0;
    let mids: number[] = [];
    let size = 0;
    let to = from;
    let frame = 0;

    const update = () => {
      const first = mids[0] ?? 0;
      const last = mids[mids.length - 1] ?? 0;
      const mid = mids[from] ?? 0;
      // Content coordinates, so scrolling the list while holding still moves the row; clamped
      // so it can't leave its group.
      const raw = y - y0 + list.scrollTop - scroll0;
      const dy = Math.max(first - mid, Math.min(last - mid, raw));
      to = dropIndex(mids, from, mid + dy);
      setDrag({ id: bot.id, start, end, from, to, dy, size });
    };

    // Auto-scroll while the pointer is near the list's top or bottom edge, faster the closer.
    const tick = () => {
      const box = list.getBoundingClientRect();
      const over =
        y < box.top + EDGE_PX
          ? y - box.top - EDGE_PX
          : y > box.bottom - EDGE_PX
            ? y - box.bottom + EDGE_PX
            : 0;
      if (over) {
        const before = list.scrollTop;
        list.scrollTop += Math.max(-12, Math.min(12, over / 3));
        if (list.scrollTop !== before) update();
      }
      frame = requestAnimationFrame(tick);
    };

    const begin = () => {
      if (phase !== "holding") return;
      clearTimeout(timer);
      phase = "dragging";
      const box = list.getBoundingClientRect();
      scroll0 = list.scrollTop;
      mids = items.slice(start, end).map((el) => {
        if (!el) return 0;
        const r = el.getBoundingClientRect();
        return r.top - box.top + scroll0 + r.height / 2;
      });
      size = item.getBoundingClientRect().height + gap;
      document.getSelection()?.removeAllRanges();
      document.documentElement.style.cursor = "grabbing";
      update();
      frame = requestAnimationFrame(tick);
    };
    const timer = setTimeout(begin, HOLD_MS);

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      y = ev.clientY;
      if (phase === "holding") {
        // Moving past the slop is a drag, not a click: pick the row up now.
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > SLOP_PX) begin();
      } else if (phase === "dragging") update();
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      if (phase === "dragging" && to !== from) moveBot(roster, group, bot.id, to);
      // Releasing a held row isn't a click on it: swallow the click that follows (once).
      if (phase !== "holding") swallowNextClick();
      cleanup();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || phase !== "dragging") return;
      ev.preventDefault();
      ev.stopPropagation();
      // Drop back in place, but keep listening so the release still doesn't open the bot.
      phase = "cancelled";
      reset();
    };
    const noSelect = (ev: Event) => {
      if (phase !== "holding") ev.preventDefault();
    };
    const reset = () => {
      cancelAnimationFrame(frame);
      document.documentElement.style.cursor = "";
      setDrag(null);
    };
    function cleanup() {
      clearTimeout(timer);
      reset();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cleanup);
      window.removeEventListener("blur", cleanup);
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("selectstart", noSelect);
      stop.current = null;
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cleanup);
    window.addEventListener("blur", cleanup);
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("selectstart", noSelect);
    stop.current = cleanup;
  };

  return { drag, onPointerDown };
}

function swallowNextClick() {
  const swallow = (ev: MouseEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    window.removeEventListener("click", swallow, true);
  };
  window.addEventListener("click", swallow, true);
  // Released off the row there may be no click at all; don't eat the next real one.
  setTimeout(() => window.removeEventListener("click", swallow, true), 0);
}

/** "+": a new bot, or once groups are around, a menu with both. */
function NewButton({ rail = false }: { rail?: boolean }) {
  const canGroup = useGroups((s) => s.ready);
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <IconButton
        ref={trigger}
        label={canGroup ? "New" : "New bot"}
        {...(canGroup ? {} : { shortcut: shortcut("N") })}
        round={!rail}
        className={rail ? RAIL_BUTTON : undefined}
        active={menu !== null}
        aria-haspopup={canGroup ? "menu" : undefined}
        aria-expanded={canGroup ? menu !== null : undefined}
        onClick={(e) => {
          if (!canGroup) return setCreateBotOpen(true);
          const box = e.currentTarget.getBoundingClientRect();
          setMenu(rail ? { x: box.right + 6, y: box.top } : { x: box.left, y: box.bottom + 4 });
        }}
      >
        <Plus className={ICON} />
      </IconButton>
      {menu ? (
        <Menu
          label="New"
          anchor={menu}
          onClose={() => {
            setMenu(null);
            trigger.current?.focus({ preventScroll: true });
          }}
          items={[
            {
              label: "New bot",
              icon: Plus,
              hint: shortcut("N"),
              onSelect: () => setCreateBotOpen(true),
            },
            {
              label: "New group chat",
              icon: UsersRound,
              hint: isMac() ? `⇧⌘${groupKey()}` : `Ctrl+Shift+${groupKey()}`,
              onSelect: () => openNewGroup(),
            },
          ]}
        />
      ) : null}
    </>
  );
}

/** The rail's icons: unfilled, 40px apart. */
const RAIL_BUTTON = "size-9";

function TopRow({ compact }: { compact: boolean }) {
  // The rail keeps its buttons at the bottom; on macOS the traffic lights need the title row.
  if (compact) return <div className={cx("app-drag shrink-0", macChrome() ? "h-[52px]" : "h-3")} />;
  return (
    <div
      className={cx(
        // Collapse on the left (where the sidebar folds to), search and new on the right.
        "app-drag pl-lights flex h-[60px] shrink-0 items-center justify-between gap-2.5 pr-4",
      )}
    >
      {/* The first to give way when the traffic lights take more room (zoomed out). */}
      <span className="flex min-w-0 flex-1 overflow-clip [overflow-clip-margin:4px]">
        <IconButton
          label="Collapse sidebar"
          shortcut={shortcut("B")}
          onClick={() => setSidebarMode("compact")}
        >
          <PanelLeftClose className={ICON} />
        </IconButton>
      </span>
      <IconButton
        label="Search"
        shortcut={shortcut("K")}
        round
        onClick={() => setPaletteOpen(true)}
      >
        <Search className={ICON} />
      </IconButton>
      <NewButton />
    </div>
  );
}

type Look = "row" | "rail" | "tile";
interface RowProps {
  readonly selected: boolean;
  /** `tile`: pinned, a big square. `rail`: just the avatar. */
  readonly look: Look;
  /** Position within the pinned / unpinned group; -1 (size 0) while it can't be rearranged. */
  readonly groupIndex: number;
  readonly groupSize: number;
  readonly onMove: (id: string, by: -1 | 1) => void;
}

function RowFor({
  row,
  threads,
  ...props
}: RowProps & { row: RosterRow; threads: ReadonlyArray<Thread> }) {
  return row.group ? (
    <GroupRow group={row.group} {...props} />
  ) : (
    <BotRow bot={row.bot} threads={threads} {...props} />
  );
}

const BotRow = memo(function BotRow({
  bot,
  threads,
  ...row
}: RowProps & { bot: Bot; threads: ReadonlyArray<Thread> }) {
  const seen = useSeen((s) => s.seen);
  const muted = useMuted((s) => s.ids.includes(bot.id));
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The thread the row talks about: whoever needs you first, else the latest conversation.
  const focus =
    threads.find((t) => t.status === "waiting") ??
    threads.find((t) => t.status === "running") ??
    threads[0];
  const view = useThreadViews((s) => (focus ? s[focus.id] : undefined));
  const draft = useDrafts((s) => (threads[0] ? s[threads[0].id] : undefined));
  const canGroup = useGroups((s) => s.ready);
  const step = usePhraseStep(focus?.status === "running" ? turnStartedAt(view) : null);
  const status = rowStatusLine(focus, view, step);
  const unread = threads.some((t) => isUnread(t, seen));

  return (
    <>
      <Row
        {...row}
        id={bot.id}
        name={bot.name}
        avatar={(size) => (
          <BlobAvatar
            avatar={bot.avatar}
            size={size}
            state={blobStateFor(focus?.status)}
            seed={bot.id}
          />
        )}
        line={
          draft && status.tone === "normal" && focus?.status !== "running"
            ? { text: `Draft: ${markdownPreview(draft) || draft}`, tone: "normal" }
            : status
        }
        unread={unread}
        muted={muted}
        onOpen={() => {
          if (focus) openThread(focus.id);
          else openBot(bot.id).catch((e: unknown) => toast(errorText(e)));
        }}
        rename={() => openBotPage(bot.id, "settings", true)}
        items={[
          {
            label: "Bot settings",
            icon: Settings,
            onSelect: () => openBotPage(bot.id),
          },
          {
            label: muted ? "Unmute" : "Mute",
            icon: muted ? Bell : BellOff,
            onSelect: () => toggleMuted(bot.id),
          },
          ...(canGroup
            ? [
                {
                  label: "New group chat",
                  icon: UsersRound,
                  onSelect: () => openNewGroup([bot.id]),
                },
              ]
            : []),
          {
            label: "Create a copy",
            icon: Copy,
            onSelect: () =>
              void duplicateBot(bot)
                .then((copy) => {
                  toast(`Made ${copy.name}.`);
                  return openBot(copy.id);
                })
                .catch((e: unknown) => toast(errorText(e))),
          },
          "divider",
          {
            label: "Delete…",
            icon: Trash2,
            danger: true,
            onSelect: () => setConfirmDelete(true),
          },
        ]}
        canMark={focus !== undefined}
        onMark={() => {
          if (unread) for (const thread of threads) markSeen(thread.id, thread.lastSeq);
          else if (focus) markUnread(focus);
        }}
      />
      {confirmDelete ? <DeleteBotDialog bot={bot} onClose={() => setConfirmDelete(false)} /> : null}
    </>
  );
});

const GroupRow = memo(function GroupRow({ group, ...row }: RowProps & { group: Group }) {
  const seen = useSeen((s) => s.seen);
  const muted = useMuted((s) => s.ids.includes(group.id));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const bots = useActivity((s) => s.bots);
  const draft = useDrafts((s) => s[group.id]);
  const title = groupTitle(group, bots);
  const step = usePhraseStep(group.turns.length ? 0 : null);
  const line = groupLine(group, bots, step);
  const unread = isUnread(group, seen);
  return (
    <>
      <Row
        {...row}
        id={group.id}
        name={title}
        avatar={(size) => <GroupAvatar group={group} size={size} />}
        line={
          draft && group.turns.length === 0
            ? { text: `Draft: ${markdownPreview(draft) || draft}`, tone: "normal" }
            : line
        }
        unread={unread}
        muted={muted}
        onOpen={() => openThread(group.id)}
        rename={() => openGroupSettings(group.id)}
        items={[
          {
            label: "Group settings",
            icon: Settings,
            onSelect: () => openGroupSettings(group.id),
          },
          {
            label: muted ? "Unmute" : "Mute",
            icon: muted ? Bell : BellOff,
            onSelect: () => toggleMuted(group.id),
          },
          "divider",
          {
            label: "Delete…",
            icon: Trash2,
            danger: true,
            onSelect: () => setConfirmDelete(true),
          },
        ]}
        canMark={group.lastSeq > 0}
        onMark={() => (unread ? markSeen(group.id, group.lastSeq) : markUnread(group))}
      />
      {confirmDelete ? (
        <DeleteGroupDialog group={group} title={title} onClose={() => setConfirmDelete(false)} />
      ) : null}
    </>
  );
});

/** One chat in the roster, however it's drawn: opening it, its menu, moving it around. */
function Row({
  id,
  name,
  avatar,
  line,
  unread,
  muted = false,
  selected,
  look,
  groupIndex,
  groupSize,
  onMove,
  onOpen,
  rename,
  items,
  canMark,
  onMark,
}: RowProps & {
  id: string;
  name: string;
  avatar: (size: number) => ReactNode;
  line: { readonly text: string; readonly tone: "normal" | "attention" | "error" };
  unread: boolean;
  muted?: boolean;
  onOpen: () => void;
  rename: () => void;
  /** Its own menu items, between the ones every row has. */
  items: ReadonlyArray<MenuEntry>;
  canMark: boolean;
  onMark: () => void;
}) {
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pinned = usePinned((s) => s.ids.includes(id));
  const tile = look === "tile";
  // Muted: a quiet dot.
  const dot = muted ? "bg-ink-30" : "bg-blue";

  return (
    <div className="group/row relative">
      <button
        ref={button}
        type="button"
        data-drag-handle
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            e.preventDefault();
            const box = e.currentTarget.getBoundingClientRect();
            setMenu({ x: box.left, y: box.bottom });
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        data-unread={unread ? "true" : undefined}
        aria-current={selected ? "true" : undefined}
        aria-label={look === "rail" ? name : undefined}
        title={look === "row" ? undefined : `${name} · ${line.text}`}
        className={cx(
          "avatar-host group relative flex items-center rounded-xl text-left transition-colors duration-100",
          tile
            ? "h-[92px] w-full flex-col justify-center gap-1.5 px-2 pt-1.5 pb-1"
            : look === "rail"
              ? "size-[54px] justify-center"
              : "min-h-[54px] w-full gap-2.5 p-2",
          selected || menu ? "bg-selected" : "hover:bg-hover active:bg-pressed",
        )}
      >
        {avatar(tile ? 56 : 36)}
        {tile ? (
          <>
            <span className="w-full truncate text-center text-[13px] leading-[18px]">{name}</span>
            {unread ? (
              <span
                aria-label="Unread"
                className={cx(
                  "absolute top-2 right-2 size-2.5 rounded-full ring-2 ring-sidebar",
                  dot,
                )}
              />
            ) : null}
          </>
        ) : look === "rail" ? (
          unread ? (
            <span
              aria-label="Unread"
              className={cx(
                "absolute top-1.5 right-1.5 size-2.5 rounded-full ring-2 ring-sidebar",
                dot,
              )}
            />
          ) : null
        ) : (
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            <span className="flex items-center gap-1.5">
              <span className="min-w-0 truncate text-[15px] leading-[22px] font-medium">
                {name}
              </span>
              {muted ? (
                <BellOff aria-label="Muted" className="size-3 shrink-0 text-ink-40" />
              ) : null}
            </span>
            <span className="flex items-center gap-2">
              <span
                className={cx(
                  "min-w-0 flex-1 truncate text-[14px] leading-[20px]",
                  line.tone === "error" ? "text-red" : "text-ink-60",
                )}
              >
                {line.text}
              </span>
              {unread ? (
                <span aria-label="Unread" className={cx("size-2 shrink-0 rounded-full", dot)} />
              ) : null}
            </span>
          </span>
        )}
      </button>
      {look === "row" ? (
        <IconButton
          label={`${name} actions`}
          aria-haspopup="menu"
          aria-expanded={!!menu}
          className={cx(
            "absolute top-1 right-1 opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 max-md:opacity-100",
            menu && "opacity-100",
          )}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            setMenu({ x: box.right, y: box.bottom + 4, alignRight: true });
          }}
        >
          <MoreHorizontal className={ICON} />
        </IconButton>
      ) : null}
      {menu ? (
        <Menu
          label={`${name} actions`}
          anchor={menu}
          onClose={() => {
            setMenu(null);
            button.current?.focus({ preventScroll: true });
          }}
          items={[
            { label: "Rename", icon: Pencil, onSelect: rename },
            {
              label: pinned ? "Unpin" : "Pin",
              icon: pinned ? PinOff : Pin,
              onSelect: () => togglePin(id),
            },
            // The keyboard way to do what press-and-hold dragging does.
            ...(groupSize > 0
              ? [
                  {
                    label: tile ? "Move left" : "Move up",
                    icon: ArrowUpToLine,
                    disabled: groupIndex <= 0,
                    onSelect: () => onMove(id, -1),
                  },
                  {
                    label: tile ? "Move right" : "Move down",
                    icon: ArrowDownToLine,
                    disabled: groupIndex >= groupSize - 1,
                    onSelect: () => onMove(id, 1),
                  },
                ]
              : []),
            ...items,
            "divider",
            {
              label: unread ? "Mark as read" : "Mark as unread",
              icon: unread ? MailOpen : Mail,
              disabled: !canMark,
              onSelect: onMark,
            },
          ]}
        />
      ) : null}
    </div>
  );
}

/** Floating "More unreads" pill when unread rows are scrolled out of view. */
function MoreUnreads({
  listRef,
  deps,
}: {
  listRef: RefObject<HTMLDivElement | null>;
  deps: ReadonlyArray<unknown>;
}) {
  const seen = useSeen((s) => s.seen);
  const [where, setWhere] = useState<"above" | "below" | null>(null);

  const measure = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const box = list.getBoundingClientRect();
    let below = false;
    let above = false;
    for (const row of list.querySelectorAll<HTMLElement>("[data-unread]")) {
      const r = row.getBoundingClientRect();
      if (r.top > box.bottom - 12) below = true;
      else if (r.bottom < box.top + 12) above = true;
    }
    setWhere(below ? "below" : above ? "above" : null);
  }, [listRef]);

  useLayoutEffect(() => {
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, seen, ...deps]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => {
      list.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, [listRef, measure]);

  if (!where) return null;
  const jump = () => {
    const list = listRef.current;
    if (!list) return;
    const box = list.getBoundingClientRect();
    const rows = [...list.querySelectorAll<HTMLElement>("[data-unread]")];
    const target =
      where === "below"
        ? rows.find((r) => r.getBoundingClientRect().top > box.bottom - 12)
        : rows.findLast((r) => r.getBoundingClientRect().bottom < box.top + 12);
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const Icon = where === "below" ? ArrowDown : ArrowUp;
  return (
    <button
      type="button"
      onClick={jump}
      className={cx(
        "absolute left-1/2 z-10 inline-flex h-7 -translate-x-1/2 animate-fade-in items-center gap-1 rounded-full bg-blue pr-3 pl-2 text-[14px] font-medium whitespace-nowrap text-white shadow-pop transition-[filter] hover:brightness-110",
        where === "below" ? "bottom-2" : "top-1",
      )}
    >
      <Icon className="size-3.5 [stroke-width:2]" />
      More unreads
    </button>
  );
}

/** Footer: the gateway you're signed in to, your apps, the computer. */
function Footer({ compact }: { compact: boolean }) {
  const host = useConnection((s) => s.serverInfo?.hostname ?? "Gateway");
  const initials =
    host
      .replace(/[^a-z0-9]/gi, "")
      .slice(0, 2)
      .toUpperCase() || "OB";
  const account = (
    <button
      type="button"
      onClick={() => openSettings()}
      className={cx(
        "flex min-w-0 items-center gap-2 rounded-full transition-colors duration-100 hover:bg-hover active:bg-pressed",
        !compact && "flex-1 pr-3",
      )}
      title={`Settings (${shortcut(",")})`}
      aria-label="Settings"
    >
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-field text-[15px] font-medium tracking-[-0.025em] text-ink-60">
        {initials}
      </span>
      {compact ? null : <span className="min-w-0 truncate text-[15px]">{host}</span>}
    </button>
  );
  if (compact)
    // Rail: the sidebar's own buttons stacked at the bottom, you last.
    return (
      <div className="flex shrink-0 flex-col items-center gap-1 pt-1 pb-4">
        <UpdateButton rail />
        <IconButton
          label="Expand sidebar"
          shortcut={shortcut("B")}
          className={RAIL_BUTTON}
          onClick={() => setSidebarMode("full")}
        >
          <PanelLeftOpen className={ICON} />
        </IconButton>
        <NewButton rail />
        <IconButton
          label="Search"
          shortcut={shortcut("K")}
          className={RAIL_BUTTON}
          onClick={() => setPaletteOpen(true)}
        >
          <Search className={ICON} />
        </IconButton>
        <IconButton label="Connect apps" className={RAIL_BUTTON} onClick={() => setAppsOpen(true)}>
          <LayoutGrid className={ICON} />
        </IconButton>
        <IconButton label="Computer" className={RAIL_BUTTON} onClick={() => setComputerOpen(true)}>
          <Monitor className={ICON} />
        </IconButton>
        <span className="mt-2">{account}</span>
      </div>
    );
  return (
    <div className="flex shrink-0 items-center gap-2 pt-1 pr-4 pb-4 pl-5">
      {account}
      {/* The account button is Settings. */}
      <IconButton label="Connect apps" round onClick={() => setAppsOpen(true)}>
        <LayoutGrid className={ICON} />
      </IconButton>
      <IconButton label="Computer" round onClick={() => setComputerOpen(true)}>
        <Monitor className={ICON} />
      </IconButton>
    </div>
  );
}

/**
 * Desktop app (T3 Code-style): appears when a newer build is on the gateway. Pressing it
 * downloads (a ring fills with progress), installs and relaunches. It has its own row above
 * the footer, which has no room to spare at the sidebar's narrower widths; an icon in the rail.
 */
function UpdateButton({ rail = false }: { rail?: boolean }) {
  const { update } = useDesktopApp();
  if (
    update?.status !== "available" &&
    update?.status !== "downloading" &&
    update?.status !== "installing"
  )
    return null;
  const busy = update.status !== "available";
  const label =
    update.status === "available"
      ? update.download
        ? `Download Open Bot ${update.version}`
        : `${update.older ? "Go back" : "Update"} to ${update.version} and restart`
      : update.status === "downloading"
        ? `Downloading ${update.version}… ${update.percent}%`
        : `Installing ${update.version}…`;
  const text =
    update.status === "available"
      ? update.download
        ? "Download update"
        : update.older
          ? "Switch and restart"
          : "Update and restart"
      : update.status === "downloading"
        ? `Downloading… ${update.percent}%`
        : "Installing…";
  const percent = update.status === "downloading" ? update.percent : 100;
  const button = (
    <button
      type="button"
      onClick={installUpdate}
      disabled={busy}
      title={label}
      aria-label={label}
      className={cx(
        "flex shrink-0 animate-fade-in items-center rounded-full transition-colors duration-100",
        rail
          ? "size-9 justify-center hover:bg-hover active:bg-pressed disabled:hover:bg-transparent"
          : "h-9 w-full gap-1 border border-line bg-elevated pr-3 pl-1 hover:bg-elevated-hover active:bg-pressed disabled:hover:bg-elevated",
      )}
    >
      <span className="relative inline-flex size-7 shrink-0 items-center justify-center">
        {busy ? (
          <svg viewBox="0 0 28 28" className="absolute inset-0 -rotate-90" aria-hidden>
            <circle cx="14" cy="14" r="12" fill="none" strokeWidth="2" className="stroke-ink-15" />
            <circle
              cx="14"
              cy="14"
              r="12"
              fill="none"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={2 * Math.PI * 12}
              strokeDashoffset={2 * Math.PI * 12 * (1 - percent / 100)}
              className={cx(
                "stroke-blue transition-[stroke-dashoffset] duration-300",
                update.status === "installing" && "animate-pulse",
              )}
            />
          </svg>
        ) : (
          <CircleArrowUp className={cx(ICON, "text-blue")} />
        )}
      </span>
      {rail ? null : <span className="min-w-0 truncate text-[15px] tabular-nums">{text}</span>}
    </button>
  );
  return rail ? button : <div className="shrink-0 px-4 pt-1 pb-2">{button}</div>;
}

function RowSkeletons({ compact }: { compact: boolean }) {
  return (
    <div className="flex flex-col gap-0.5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className={cx(
            "flex items-center gap-2.5",
            compact ? "size-[54px] justify-center" : "p-2",
          )}
        >
          <span className="size-9 rounded-[10px] bg-card" />
          {compact ? null : (
            <span className="flex flex-1 flex-col gap-1.5">
              <span className="h-3 w-24 rounded bg-card" />
              <span className="h-2.5 w-36 rounded bg-card" />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function EmptyRoster() {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
      <BlobAvatar avatar={{ shape: "cat", color: "white" }} size={56} state="idle" />
      <p className="text-[14px] leading-[20px] text-ink-60">
        Bots are coworkers that run Codex, Claude or Antigravity on your gateway.
      </p>
      <Button variant="primary" size="sm" onClick={() => setCreateBotOpen(true)}>
        Create a bot
      </Button>
    </div>
  );
}
