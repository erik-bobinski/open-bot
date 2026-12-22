import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { BlobAvatar } from "./components/BlobAvatar.tsx";
import { Button, cx, isMac, Spinner, useEscape } from "./components/ui.tsx";
import { loadProviders, useProviders } from "@open-bot/client/state/providers";
import { CreateBotHost } from "./features/botEditor/CreateBotDialog.tsx";
import { ConnectAppsHost } from "./features/apps/ConnectApps.tsx";
import { focusComposer } from "./features/chat/Composer.tsx";
import { CommandPaletteHost } from "./features/palette/CommandPalette.tsx";
import { ChatView, MobileBar } from "./features/chat/ChatView.tsx";
import { ComputerHost } from "./features/computer/ComputerView.tsx";
import { ConnectScreen } from "./features/connect/ConnectScreen.tsx";
import { ReconnectPill } from "./features/connect/ConnectionStatus.tsx";
import { DetailsPane } from "./features/details/DetailsPane.tsx";
import { BotPage } from "./features/botPage/BotPage.tsx";
import { GroupDialogHost } from "./features/groups/GroupDialog.tsx";
import { Sidebar } from "./features/roster/Sidebar.tsx";
import { ShortcutsHost } from "./features/settings/Shortcuts.tsx";
import { SettingsHost } from "./features/settings/SettingsDialog.tsx";
import { TooltipHost } from "./components/Tooltip.tsx";
import { useMediaQuery } from "./lib/useMediaQuery.ts";
import { useGatewayStream } from "@open-bot/client/rpc/hooks";
import { currentRows, errorText, openBot, openRow } from "@open-bot/client/state/actions";
import { applyGroups, groupsUnavailable, useGroups } from "@open-bot/client/state/groups";
import { applyActivity, sortBots, useActivity } from "@open-bot/client/state/activity";
import { AGENT_FIX, type AgentFix } from "@open-bot/client/labels";
import { useConnection } from "@open-bot/client/state/connection";
import { dismissToast, toast, useToast } from "@open-bot/client/state/toast";
import {
  currentThreadId,
  openNewGroup,
  openSettings,
  openThread,
  setCreateBotOpen,
  setDetailsOpen,
  setDrawerOpen,
  setPaletteOpen,
  setShortcutsOpen,
  setSidebarMode,
  setSidebarWidth,
  setDetailsWidth,
  DETAILS_DEFAULT,
  DETAILS_MAX,
  DETAILS_MIN,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  toggleDetails,
  useUi,
} from "./state/ui.ts";

export function App() {
  const status = useConnection((s) => s.status);
  const hasClient = useConnection((s) => s.client !== null);
  // Once the Connect screen has been shown, keep it up while the user's own attempt connects.
  const [showConnect, setShowConnect] = useState(false);
  const wantConnect =
    status === "unconfigured" || status === "failed"
      ? true
      : status === "connected"
        ? false
        : showConnect;
  if (wantConnect !== showConnect) setShowConnect(wantConnect);

  const screen =
    status === "loading" || (status === "connecting" && !showConnect && !hasClient) ? (
      <Splash />
    ) : status === "unconfigured" ||
      status === "failed" ||
      (status === "connecting" && showConnect) ? (
      <ConnectScreen />
    ) : (
      <Shell />
    );
  return (
    <>
      {window.openBot?.platform ? (
        // Desktop app: the whole top edge drags the window. It MUST be the first element:
        // Chromium applies drag / no-drag regions in document order, so only buttons and
        // selects rendered *after* it can carve themselves out. Rendered last, it covered them.
        <div
          aria-hidden
          className="app-drag pointer-events-none fixed inset-x-0 top-0 z-[1] h-11"
        />
      ) : null}
      {screen}
    </>
  );
}

function Splash() {
  const url = useConnection((s) => s.settings?.url);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-panel text-ink-60">
      <BlobAvatar avatar={{ shape: "cat", color: "white" }} size={48} state="thinking" />
      <div className="text-[14px]">
        {url ? `Connecting to ${url.replace(/^https?:\/\//, "")}…` : "Starting…"}
      </div>
    </div>
  );
}

/** The collapsed rail: 88px, which also clears macOS's traffic lights. */
const COMPACT_WIDTH = 88;
/** Dragged in from full width it folds to the rail below its minimum; dragged out from the rail it opens past here. */
const RAIL_OPENS_AT = 146;
/** Overlay / sheet details keep a fixed width; only the inline column is resizable. */
const DETAILS_WIDTH = Math.min(DETAILS_DEFAULT, 400);

function Shell() {
  const view = useUi((s) => s.view);
  const drawerOpen = useUi((s) => s.drawerOpen);
  const sidebarMode = useUi((s) => s.sidebarMode);
  const sidebarWidth = useUi((s) => s.sidebarWidth);
  const detailsOpen = useUi((s) => s.detailsOpen);
  const detailsWidth = useUi((s) => s.detailsWidth);
  const [resizingDetails, setResizingDetails] = useState(false);
  /** The sidebar's width while its edge is being dragged: it follows the pointer, and snaps after. */
  const [sidebarDrag, setSidebarDrag] = useState<number | null>(null);
  const desktop = useMediaQuery("(min-width: 768px)");
  const wide = useMediaQuery("(min-width: 1100px)");
  const compact = sidebarMode === "compact";

  useGatewayStream({
    open: (client) => client["activity.subscribe"](),
    onItem: applyActivity,
    deps: [],
    retryMs: 2000,
  });
  const groupsError = useGatewayStream({
    open: (client) => client["groups.subscribe"](),
    onItem: applyGroups,
    deps: [],
    // An older gateway has no group chats: no hurry to ask again.
    retryMs: 15_000,
  });
  useEffect(() => {
    if (groupsError) groupsUnavailable();
  }, [groupsError]);
  useShortcuts(desktop);

  const threadId = view.kind === "thread" ? view.threadId : null;
  const detailsMode: "column" | "overlay" | "sheet" = wide
    ? "column"
    : desktop
      ? "overlay"
      : "sheet";
  const detailsShown = threadId !== null && detailsOpen;
  // Overlay / sheet details close with Esc; the inline column doesn't need to.
  useEscape(() => setDetailsOpen(false), detailsShown && detailsMode !== "column");
  useEscape(() => setDrawerOpen(false), drawerOpen && !desktop);

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-panel pt-[var(--strip)]">
      {desktop ? (
        <aside
          className={cx(
            "relative flex shrink-0 border-r border-line",
            // Fold and unfold smoothly, but follow the pointer 1:1 while resizing.
            sidebarDrag === null &&
              "transition-[width] duration-200 ease-out motion-reduce:transition-none",
          )}
          style={{ width: sidebarDrag ?? (compact ? COMPACT_WIDTH : sidebarWidth) }}
        >
          <div className="min-w-0 flex-1 overflow-hidden">
            <Sidebar compact={compact} />
          </div>
          <ResizeHandle
            edge="right"
            label="Resize sidebar"
            width={sidebarWidth}
            min={SIDEBAR_MIN}
            max={SIDEBAR_MAX}
            fallback={SIDEBAR_DEFAULT}
            set={setSidebarWidth}
            rail={{
              width: COMPACT_WIDTH,
              opensAt: RAIL_OPENS_AT,
              on: compact,
              set: (on) => setSidebarMode(on ? "compact" : "full"),
              drag: setSidebarDrag,
            }}
          />
        </aside>
      ) : drawerOpen ? (
        <div className="fixed inset-x-0 top-[var(--strip)] bottom-0 z-40 flex">
          <aside className="flex h-full w-[86vw] max-w-[340px] animate-slide-left shadow-pop">
            <Sidebar />
          </aside>
          <button
            type="button"
            aria-label="Close sidebar"
            tabIndex={-1}
            className="flex-1 animate-fade-in bg-overlay"
            onClick={() => setDrawerOpen(false)}
          />
        </div>
      ) : null}

      <main
        className={cx(
          "flex min-w-0 flex-1 flex-col",
          !(detailsShown && detailsMode === "column") && "window-edge",
        )}
      >
        {view.kind === "bot" ? (
          <BotPage botId={view.botId} tab={view.tab} />
        ) : threadId ? (
          <ChatView threadId={threadId} />
        ) : (
          <Home />
        )}
      </main>

      {threadId !== null && detailsMode === "column" ? (
        <div
          className={cx(
            "window-edge relative shrink-0",
            // Animate open/close, but follow the pointer 1:1 while resizing.
            !resizingDetails &&
              "transition-[width] duration-200 ease-out motion-reduce:transition-none",
          )}
          style={{ width: detailsOpen ? detailsWidth : 0 }}
          aria-hidden={!detailsOpen}
          inert={!detailsOpen}
        >
          <div className="h-full overflow-hidden">
            <div className="h-full border-l border-line" style={{ width: detailsWidth }}>
              <DetailsPane threadId={threadId} visible={detailsOpen} />
            </div>
          </div>
          {detailsOpen ? (
            <ResizeHandle
              edge="left"
              label="Resize details"
              width={detailsWidth}
              min={DETAILS_MIN}
              max={DETAILS_MAX}
              fallback={DETAILS_DEFAULT}
              set={setDetailsWidth}
              onCollapse={() => setDetailsOpen(false)}
              onResizing={setResizingDetails}
            />
          ) : null}
        </div>
      ) : null}
      {detailsShown && detailsMode === "overlay" ? (
        <>
          <button
            type="button"
            aria-label="Close details"
            tabIndex={-1}
            className="fixed inset-0 z-30 animate-fade-in bg-overlay/40"
            onClick={() => setDetailsOpen(false)}
          />
          <div
            className="window-edge fixed top-0 right-0 bottom-0 z-30 animate-slide-right shadow-pop"
            style={{ width: DETAILS_WIDTH }}
          >
            <DetailsPane threadId={threadId} visible />
          </div>
        </>
      ) : null}
      {detailsShown && detailsMode === "sheet" ? (
        <div className="fixed inset-x-0 top-[var(--strip)] bottom-0 z-40 animate-sheet-up">
          <DetailsPane threadId={threadId} visible sheet />
        </div>
      ) : null}

      <ComputerHost />
      <SettingsHost />
      <CommandPaletteHost />
      <ShortcutsHost />
      <CreateBotHost />
      <GroupDialogHost />
      <ConnectAppsHost />
      <ReconnectPill />
      <Toast />
      <TooltipHost />
    </div>
  );
}

/**
 * Keyboard-focusable column resize handle. `edge` is the side of the column it sits on. Dragging
 * well past the minimum folds the sidebar to its icon rail (and dragging the rail's edge out opens
 * it again, in the same drag or a later one), or closes the details.
 */
function ResizeHandle({
  edge,
  label,
  width,
  min,
  max,
  fallback,
  set,
  rail,
  onCollapse,
  onResizing,
}: {
  edge: "left" | "right";
  label: string;
  width: number;
  min: number;
  max: number;
  fallback: number;
  set: (width: number) => void;
  /** The column folds to a narrow rail that this handle can open again. */
  rail?: {
    readonly width: number;
    /** Dragged out from the rail, it opens past this width. */
    readonly opensAt: number;
    readonly on: boolean;
    readonly set: (on: boolean) => void;
    /** The width under the pointer while dragging; null once it's let go. */
    readonly drag: (width: number | null) => void;
  };
  /** Without a rail: dragged well past the minimum. */
  onCollapse?: () => void;
  onResizing?: (resizing: boolean) => void;
}) {
  const shown = rail?.on ? rail.width : width;
  const start = useRef<{ x: number; w: number; fromRail: boolean; last: number | null } | null>(
    null,
  );
  // A handle on the column's left edge grows the column when dragged left.
  const sign = edge === "right" ? 1 : -1;
  const end = () => {
    const drag = start.current;
    if (!drag) return;
    start.current = null;
    if (rail && drag.last !== null) {
      // Opened from the rail it goes back to the width it had; otherwise it stays where it's let go.
      if (!rail.on && !drag.fromRail) set(drag.last);
      rail.drag(null);
    }
    onResizing?.(false);
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, w: shown, fromRail: rail?.on === true, last: null };
    onResizing?.(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    const dx = e.clientX - start.current.x;
    if (Math.abs(dx) < 3 && start.current.last === null) return; // a click, not a drag
    const next = start.current.w + sign * dx;
    if (rail) {
      const at = Math.min(max, Math.max(rail.width, next));
      start.current.last = at;
      const fold = at < (start.current.fromRail ? rail.opensAt : min);
      if (fold !== rail.on) rail.set(fold);
      rail.drag(at);
      return;
    }
    if (next < min - 56) {
      end();
      onCollapse?.();
      return;
    }
    set(next);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 32 : 16;
    const by = e.key === "ArrowLeft" ? -sign * step : e.key === "ArrowRight" ? sign * step : 0;
    if (rail && (by || e.key === "Home" || e.key === "End" || e.key === "Enter")) {
      if (e.key === "Enter") rail.set(!rail.on);
      else if (e.key === "Home" || (by < 0 && width <= min)) rail.set(true);
      else if (rail.on && by < 0) return;
      else {
        if (!rail.on) set(by ? width + by : max);
        else if (e.key === "End") set(max);
        rail.set(false);
      }
    } else if (by) set(width + by);
    else if (e.key === "Home") set(min);
    else if (e.key === "End") set(max);
    else return;
    e.preventDefault();
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={rail?.width ?? min}
      aria-valuemax={max}
      aria-valuenow={shown}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => {
        set(fallback);
        rail?.set(false);
      }}
      onKeyDown={onKeyDown}
      className={cx(
        "app-no-drag group absolute top-0 bottom-0 z-10 flex w-[9px] cursor-col-resize touch-none justify-center focus-visible:outline-none",
        edge === "right" ? "-right-[5px]" : "-left-[5px]",
      )}
    >
      {/* Blue edge, a beat after the pointer arrives so passing over it doesn't flash. */}
      <span className="h-full w-[3px] transition-colors duration-100 group-hover:bg-accent/50 group-hover:delay-100 group-focus-visible:bg-blue group-active:bg-blue" />
    </div>
  );
}

function useShortcuts(desktop: boolean) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const ui = useUi.getState();
      if (e.defaultPrevented || e.isComposing || ui.computerOpen) return;
      const mod = isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const key = e.key.toLowerCase();
      if (
        ui.settings ||
        ui.createBotOpen ||
        ui.groupDialog ||
        ui.appsOpen ||
        ui.paletteOpen ||
        document.querySelector('[aria-modal="true"]')
      ) {
        if (mod && key === "k" && ui.paletteOpen) {
          e.preventDefault();
          setPaletteOpen(false);
        }
        return;
      }
      const current = currentThreadId();
      const { threads } = useActivity.getState();
      const botId = current ? threads[current]?.botId : undefined;
      const run = (task: Promise<void>) =>
        void task.catch((error: unknown) => toast(errorText(error)));
      const jump = (offset: number, relative: boolean) => {
        const ordered = currentRows();
        if (!ordered.length) return;
        const index = ordered.findIndex((row) => row.id === (botId ?? current));
        const next = relative
          ? ordered[Math.max(0, Math.min(ordered.length - 1, index + offset))]
          : ordered[offset];
        if (next) run(openRow(next));
      };
      if (e.altKey && !e.metaKey && !e.ctrlKey && (key === "arrowup" || key === "arrowdown")) {
        e.preventDefault();
        jump(key === "arrowup" ? -1 : 1, true);
        return;
      }
      if (!mod || e.altKey) return;
      let handled = true;
      if (key === "n" && !e.shiftKey) setCreateBotOpen(true);
      // Shift+N in the desktop app; in a browser that opens a private window, so Shift+G works too.
      else if ((key === "n" || key === "g") && e.shiftKey && useGroups.getState().ready)
        openNewGroup();
      else if (key === "k") setPaletteOpen(true);
      else if (/^[1-9]$/.test(key)) jump(Number(key) - 1, false);
      else if (key === "i" && !e.shiftKey) focusComposer();
      else if (key === "/") setShortcutsOpen(true);
      else if (key === "b") {
        if (desktop) {
          const mode = useUi.getState().sidebarMode;
          setSidebarMode(mode === "full" ? "compact" : "full");
        } else setDrawerOpen(!useUi.getState().drawerOpen);
      } else if (key === ",") openSettings();
      else if (key === "." || (key === "i" && e.shiftKey)) toggleDetails();
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [desktop]);
}

/** No conversation open: jump to the latest one, or offer the bots (or onboarding). */
function Home() {
  const ready = useActivity((s) => s.ready);
  const bots = useActivity((s) => s.bots);
  const threads = useActivity((s) => s.threads);
  const sorted = useMemo(() => sortBots(Object.values(bots)), [bots]);
  const groups = useGroups((s) => s.groups);
  const latest = useMemo(
    () =>
      [...Object.values(threads), ...Object.values(groups)].sort(
        (a, b) => b.updatedAt - a.updatedAt,
      )[0],
    [threads, groups],
  );

  const groupsSettled = useGroups((s) => s.settled);
  useEffect(() => {
    if (ready && groupsSettled && latest) openThread(latest.id);
  }, [ready, groupsSettled, latest]);

  return (
    <div className="flex h-full flex-col bg-panel">
      <MobileBar />
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 py-10">
        {!ready || latest ? (
          <Spinner className="text-ink-40" />
        ) : sorted.length === 0 ? (
          <div className="flex max-w-[340px] flex-col items-center text-center">
            <BlobAvatar avatar={{ shape: "owl", color: "purple" }} size={96} state="idle" />
            <h1 className="mt-5 text-[22px] leading-7 font-semibold">Create your first bot</h1>
            <p className="mt-2 text-[15px] leading-[22px] text-ink-60">
              A bot is a coworker that runs Codex, Claude or Antigravity on your gateway, in a
              folder you choose, with its own rules.
            </p>
            <Button
              variant="primary"
              className="mt-5 h-10 px-4"
              onClick={() => setCreateBotOpen(true)}
            >
              Create bot
            </Button>
            <AgentReadiness />
          </div>
        ) : (
          <div className="flex flex-col items-center">
            <p className="mb-5 text-[15px] text-ink-60">Who do you want to talk to?</p>
            <div className="flex max-w-[520px] flex-wrap justify-center gap-2">
              {sorted.map((bot) => (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => {
                    openBot(bot.id).catch((e: unknown) => toast(errorText(e)));
                  }}
                  className="avatar-host flex w-[104px] flex-col items-center gap-2 rounded-xl p-3 transition-colors duration-100 hover:bg-hover"
                >
                  <BlobAvatar avatar={bot.avatar} size={56} seed={bot.id} />
                  <span className="w-full truncate text-[14px] font-medium">{bot.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** First run: which agents the gateway can actually use, and the one command to fix the rest. */
function AgentReadiness() {
  const list = useProviders((s) => s.list);
  useEffect(() => {
    void loadProviders();
  }, []);
  if (!list) return null;
  return (
    <div className="mt-6 w-full rounded-xl bg-card p-1.5 text-left">
      <div className="px-2.5 pt-1.5 pb-1 text-[13px] text-ink-60">Agents on your gateway</div>
      {list.map((p) => {
        const ready = p.installed && p.authenticated !== false;
        const fix = AGENT_FIX[p.kind];
        return (
          <div key={p.kind} className="flex items-start gap-2 rounded-lg px-2.5 py-1.5">
            <span
              className={cx(
                "mt-1.5 size-2 shrink-0 rounded-full",
                ready ? "bg-green" : "bg-orange",
              )}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <div className="text-[14.5px]">
                {p.label}
                <span className="text-ink-60">{ready ? ` · ${p.detail}` : ""}</span>
              </div>
              {!ready && fix ? <FixLine fix={p.installed ? fix.login : fix.install} /> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function FixLine({ fix }: { fix: AgentFix }) {
  return (
    <div className="text-[13px] leading-[19px] text-ink-60">
      {fix.lead}
      {fix.cmd ? (
        <>
          {" "}
          <code className="rounded bg-panel px-1 py-px font-mono text-[12.5px] whitespace-nowrap text-ink select-all">
            {fix.cmd}
          </code>
        </>
      ) : null}
      {fix.tail ? ` ${fix.tail}` : null}
    </div>
  );
}

function Toast() {
  const text = useToast((s) => s.text);
  const id = useToast((s) => s.id);
  if (!text) return null;
  return (
    <div
      key={id}
      role="alert"
      className={cx(
        "fixed bottom-24 left-1/2 z-[80] flex max-w-[min(520px,calc(100vw-32px))] -translate-x-1/2 animate-rise-in items-center gap-3 rounded-full bg-computer-bar py-2 pr-2 pl-4 text-[14px] text-white shadow-pop",
      )}
    >
      <span className="min-w-0 flex-1 break-words">{text}</span>
      <button
        type="button"
        onClick={dismissToast}
        className="h-7 shrink-0 rounded-full px-2.5 text-white/70 hover:bg-white/10 hover:text-white"
      >
        Dismiss
      </button>
    </div>
  );
}
