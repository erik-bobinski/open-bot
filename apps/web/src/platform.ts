import { configurePlatform } from "@open-bot/client/platform";
import type { ConnectionSettings } from "@open-bot/client/rpc/settings";

import { currentThreadId, openHome, openThread } from "./state/ui.ts";

/** Preload bridge exposed by apps/desktop. Optional: absent in a plain browser. */
export interface OpenBotBridge {
  /** `process.platform` of the desktop shell ("darwin" reserves room for the traffic lights). */
  readonly platform?: string;
  readonly getConnection?: () => Promise<ConnectionSettings | null>;
  readonly setConnection?: (settings: ConnectionSettings) => Promise<unknown> | void;
  /** The theme setting, for what the OS draws. */
  readonly setTheme?: (theme: string) => Promise<void>;
  /** What's under the window buttons is dark whatever the theme. */
  readonly setDarkCorner?: (dark: boolean) => Promise<void>;
  readonly setBadge?: (count: number) => Promise<unknown> | void;
  /** `threadId`: the chat a click on it opens. */
  readonly notify?: (notification: {
    title: string;
    body: string;
    threadId: string;
  }) => Promise<unknown> | void;
  /** Gateway URL baked into the desktop build + a device name for pairing requests. */
  readonly getDefaults?: () => Promise<{ url: string; deviceName: string } | null>;
  /** Desktop build version + updater state (see state/desktopApp.ts). */
  readonly getAppInfo?: () => Promise<{
    version: string;
    update: unknown;
  } | null>;
  readonly onUpdateState?: (listener: (state: unknown) => void) => () => void;
  readonly checkForUpdates?: () => Promise<void>;
  readonly installUpdate?: () => Promise<void>;
  /** Quick chat (desktop): the bar is done, open this chat in the main window (null: just hide). */
  readonly quickDone?: (threadId: string | null) => Promise<void>;
  readonly quickHide?: () => Promise<void>;
  readonly onQuickShown?: (listener: () => void) => () => void;
  /** Main window: a native browser command on Windows or Linux. */
  readonly onNavigate?: (listener: (direction: "back" | "forward") => void) => () => void;
  /** Main window: Settings… was picked in the Mac menu bar. */
  readonly onOpenSettings?: (listener: () => void) => () => void;
  /** Main window: open a chat sent from the quick bar, or whose notification was clicked. */
  readonly onOpenThread?: (listener: (threadId: string) => void) => () => void;
}

/** The desktop app on Windows and Linux: the OS draws its window buttons over the top right corner. */
export const buttonsOnTop = (): boolean =>
  window.openBot?.platform !== undefined && window.openBot.platform !== "darwin";

declare global {
  interface Window {
    openBot?: OpenBotBridge;
  }
}

const STORAGE_KEY = "open-bot.connection";

function readStorage(): Partial<ConnectionSettings> | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    return {
      ...(typeof record.url === "string" ? { url: record.url } : {}),
      ...(typeof record.token === "string" ? { token: record.token } : {}),
    };
  } catch {
    return null;
  }
}

function writeStorage(settings: ConnectionSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private mode / blocked storage: the session still works, it just isn't remembered.
  }
}

/** Consumes a `#token=...` hash once, then scrubs it from the address bar. */
function takeHashToken(): string | null {
  try {
    const hash = window.location.hash.replace(/^#/, "");
    if (!hash) return null;
    const params = new URLSearchParams(hash);
    const token = params.get("token");
    if (!token) return null;
    params.delete("token");
    const rest = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ""}`,
    );
    return token;
  } catch {
    return null;
  }
}

/** True when this page was served over http(s) — i.e. most likely by the gateway itself. */
const servedOverHttp = (): boolean =>
  typeof window !== "undefined" && /^https?:$/.test(window.location.protocol);

const gatewayOrigin = (): string =>
  servedOverHttp() && !import.meta.env.DEV ? window.location.origin : "";

/**
 * Resolves the initial connection settings:
 * 1. Electron preload bridge,
 * 2. browser served by the gateway: `location.origin` + `#token=` (first time) / localStorage,
 * 3. otherwise `null` → Connect screen.
 */
async function loadSettings(): Promise<ConnectionSettings | null> {
  const bridge = window.openBot;
  if (bridge?.getConnection) {
    try {
      const fromBridge = await bridge.getConnection();
      if (fromBridge && fromBridge.url && fromBridge.token) return fromBridge;
    } catch {
      // fall through to the Connect screen
    }
    return null;
  }

  const hashToken = takeHashToken();
  const stored = readStorage();
  const url = stored?.url || gatewayOrigin();
  const token = hashToken ?? stored?.token ?? "";
  if (hashToken && url) writeStorage({ url, token: hashToken });
  return url && token ? { url, token } : null;
}

function draftSettings(): ConnectionSettings {
  const stored = readStorage();
  return { url: stored?.url ?? gatewayOrigin(), token: stored?.token ?? "" };
}

async function saveSettings(settings: ConnectionSettings): Promise<void> {
  const bridge = window.openBot;
  if (bridge?.setConnection) {
    await bridge.setConnection(settings);
    return;
  }
  writeStorage(settings);
}

async function deviceName(): Promise<string> {
  try {
    const defaults = await window.openBot?.getDefaults?.();
    if (defaults?.deviceName) return defaults.deviceName;
  } catch {
    // fall back below
  }
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua)
    ? "iPhone"
    : /Mac/.test(ua)
      ? "Mac"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : "Linux";
  return `${os} browser`;
}

/** Wires the shared client to this window: storage, the Electron bridge, focus and routing. */
export function installWebPlatform(): void {
  let focused = typeof document !== "undefined" && document.hasFocus();
  window.addEventListener("focus", () => {
    focused = true;
  });
  window.addEventListener("blur", () => {
    focused = false;
  });
  const best = (f: () => Promise<unknown> | void | undefined) => {
    try {
      void Promise.resolve(f()).catch(() => {});
    } catch {
      // Desktop integration is best-effort.
    }
  };
  configurePlatform({
    kind: typeof window.openBot?.getConnection === "function" ? "desktop" : "browser",
    loadSettings,
    draftSettings,
    saveSettings,
    defaultUrl: async () => (await window.openBot?.getDefaults?.())?.url || null,
    deviceName,
    isLooking: () => document.visibilityState === "visible" && focused,
    setBadge: (count) => best(() => window.openBot?.setBadge?.(count)),
    notify: ({ title, body, threadId }) =>
      best(() => window.openBot?.notify?.({ title, body, threadId })),
    openThread,
    openHome,
    currentThreadId,
  });
}
