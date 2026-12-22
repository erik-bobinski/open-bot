import { desktopFor, setComputerTarget } from "@open-bot/client/state/computer";
import { create } from "zustand";

import { isBoolean, isNumber, readJson, writeJson } from "@open-bot/client/lib/storage";

export type BotPageTab = "settings" | "knowledge";
export type MainView =
  | { readonly kind: "home" }
  | { readonly kind: "thread"; readonly threadId: string }
  /** A bot's page: its settings and knowledge, over the chat. */
  | {
      readonly kind: "bot";
      readonly botId: string;
      readonly tab: BotPageTab;
      /** The chat to go back to when it closes. */
      readonly back: string | null;
    };

export type DetailsTab = "activity" | "library";
export type SettingsSection =
  | "general"
  | "account"
  | "usage"
  | "agents"
  | "permissions"
  | "vault"
  | "devices"
  | "about";
export type Theme = "system" | "light" | "dark";
export type SidebarMode = "full" | "compact";

export type GroupDialogState =
  | { readonly kind: "new"; readonly memberIds: ReadonlyArray<string>; readonly draft: string }
  | { readonly kind: "edit"; readonly groupId: string };

export interface UiState {
  readonly view: MainView;
  /** Right details pane (wide screens: inline column; narrow: sheet). */
  readonly detailsOpen: boolean;
  readonly detailsTab: DetailsTab;
  /** Full-window computer overlay. */
  readonly computerOpen: boolean;
  readonly settings: SettingsSection | null;
  readonly shortcutsOpen: boolean;
  readonly paletteOpen: boolean;
  readonly renameTick: number;
  readonly createBotOpen: boolean;
  /** The group chat dialog: a new one (with some bots picked already), or a group's settings. */
  readonly groupDialog: GroupDialogState | null;
  /** Connect apps (MCP servers) dialog. */
  readonly appsOpen: boolean;
  /** Narrow screens: sidebar drawer open. */
  readonly drawerOpen: boolean;
  readonly sidebarMode: SidebarMode;
  readonly sidebarWidth: number;
  /** Details pane width when it sits inline as a column (wide windows). */
  readonly detailsWidth: number;
  readonly theme: Theme;
}

const KEYS = {
  details: "open-bot.detailsOpen",
  sidebarMode: "open-bot.sidebarMode",
  sidebarWidth: "open-bot.sidebarWidth",
  detailsWidth: "open-bot.detailsWidth",
  theme: "open-bot.theme",
} as const;

/** The sidebar's limits: narrower than the minimum is the icon rail. */
export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 400;
export const SIDEBAR_DEFAULT = 240;
export const DETAILS_MIN = 300;
export const DETAILS_MAX = 640;
export const DETAILS_DEFAULT = 460;

const isTheme = (v: unknown): v is Theme => v === "system" || v === "light" || v === "dark";
const isSidebarMode = (v: unknown): v is SidebarMode => v === "full" || v === "compact";

/** Deep links: `#thread=<id>` and/or `#view=computer` (may be combined with `token=`). */
function initialLink(): { view: MainView; computer: boolean } {
  try {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const thread = params.get("thread");
    return {
      view: thread ? { kind: "thread", threadId: thread } : { kind: "home" },
      computer: params.get("view") === "computer",
    };
  } catch {
    return { view: { kind: "home" }, computer: false };
  }
}

const link = initialLink();

const wideOnLoad = (): boolean => {
  try {
    return window.innerWidth >= 1100;
  } catch {
    return true;
  }
};

export const useUi = create<UiState>(() => ({
  view: link.view,
  // On narrow windows the pane is a sheet over the chat: never open it on load there.
  detailsOpen: readJson(KEYS.details, true, isBoolean) && wideOnLoad(),
  detailsTab: "activity",
  computerOpen: link.computer,
  settings: null,
  paletteOpen: false,
  shortcutsOpen: false,
  renameTick: 0,
  createBotOpen: false,
  groupDialog: null,
  appsOpen: false,
  drawerOpen: false,
  sidebarMode: readJson(KEYS.sidebarMode, "full", isSidebarMode),
  sidebarWidth: Math.min(
    SIDEBAR_MAX,
    Math.max(SIDEBAR_MIN, readJson(KEYS.sidebarWidth, SIDEBAR_DEFAULT, isNumber)),
  ),
  detailsWidth: Math.min(
    DETAILS_MAX,
    Math.max(DETAILS_MIN, readJson(KEYS.detailsWidth, DETAILS_DEFAULT, isNumber)),
  ),
  theme: readJson(KEYS.theme, "system", isTheme),
}));

/** Keeps `#thread=` current so a reload (or a copied URL) reopens the same conversation. */
function syncHash(threadId: string | null): void {
  try {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (threadId) params.set("thread", threadId);
    else params.delete("thread");
    params.delete("token");
    const hash = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}${hash ? `#${hash}` : ""}`,
    );
  } catch {
    // no history (tests)
  }
}

export const openThread = (threadId: string) => {
  syncHash(threadId);
  useUi.setState({ view: { kind: "thread", threadId }, drawerOpen: false });
};
export const openHome = () => {
  syncHash(null);
  useUi.setState({ view: { kind: "home" }, drawerOpen: false });
};

export const setDetailsOpen = (detailsOpen: boolean) => {
  writeJson(KEYS.details, detailsOpen);
  useUi.setState({ detailsOpen });
};
export const toggleDetails = () => setDetailsOpen(!useUi.getState().detailsOpen);
export const setDetailsTab = (detailsTab: DetailsTab) => useUi.setState({ detailsTab });

/** Opens a bot's page (Settings or Knowledge); `rename` focuses its name. */
export const openBotPage = (botId: string, tab: BotPageTab = "settings", rename = false) =>
  useUi.setState((s) => ({
    view: {
      kind: "bot",
      botId,
      tab,
      back: s.view.kind === "thread" ? s.view.threadId : s.view.kind === "bot" ? s.view.back : null,
    },
    drawerOpen: false,
    renameTick: s.renameTick + Number(rename),
  }));
export const setBotPageTab = (tab: BotPageTab) =>
  useUi.setState((s) => (s.view.kind === "bot" ? { view: { ...s.view, tab } } : {}));
export const closeBotPage = () => {
  const view = useUi.getState().view;
  if (view.kind !== "bot") return;
  if (view.back) openThread(view.back);
  else openHome();
};

export const setComputerOpen = (computerOpen: boolean) =>
  useUi.setState({ computerOpen, drawerOpen: false });
/** Open the computer on a bot's desktop: its own, or the host's (docs/bot-desktops.md). */
export const openComputerFor = (bot: Parameters<typeof desktopFor>[0]) => {
  setComputerTarget(desktopFor(bot));
  setComputerOpen(true);
};
export const openSettings = (section: SettingsSection = "general") =>
  useUi.setState({ settings: section, drawerOpen: false });
export const closeSettings = () => useUi.setState({ settings: null });
export const setCreateBotOpen = (createBotOpen: boolean) =>
  useUi.setState({ createBotOpen, drawerOpen: false });
/** New group chat, with these bots picked and this waiting in its composer. */
export const openNewGroup = (memberIds: ReadonlyArray<string> = [], draft = "") =>
  useUi.setState({ groupDialog: { kind: "new", memberIds, draft }, drawerOpen: false });
export const openGroupSettings = (groupId: string) =>
  useUi.setState({ groupDialog: { kind: "edit", groupId }, drawerOpen: false });
export const closeGroupDialog = () => useUi.setState({ groupDialog: null });
export const setAppsOpen = (appsOpen: boolean) => useUi.setState({ appsOpen, drawerOpen: false });
export const setDrawerOpen = (drawerOpen: boolean) => useUi.setState({ drawerOpen });

export const setSidebarMode = (sidebarMode: SidebarMode) => {
  writeJson(KEYS.sidebarMode, sidebarMode);
  useUi.setState({ sidebarMode });
};
export const setSidebarWidth = (width: number) => {
  const sidebarWidth = Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width)));
  writeJson(KEYS.sidebarWidth, sidebarWidth);
  useUi.setState({ sidebarWidth });
};

export const setDetailsWidth = (width: number) => {
  const detailsWidth = Math.round(Math.min(DETAILS_MAX, Math.max(DETAILS_MIN, width)));
  writeJson(KEYS.detailsWidth, detailsWidth);
  useUi.setState({ detailsWidth });
};

export const setShortcutsOpen = (shortcutsOpen: boolean) => useUi.setState({ shortcutsOpen });

export const setPaletteOpen = (paletteOpen: boolean) => useUi.setState({ paletteOpen });

export const setTheme = (theme: Theme) => {
  writeJson(KEYS.theme, theme);
  applyTheme(theme);
  useUi.setState({ theme });
};

/** `data-theme` on <html> overrides the system preference; "system" removes it. */
export function applyTheme(theme: Theme): void {
  try {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    void window.openBot?.setTheme?.(theme);
  } catch {
    // no DOM (tests)
  }
}

export const currentThreadId = (): string | null => {
  const view = useUi.getState().view;
  return view.kind === "thread" ? view.threadId : null;
};
