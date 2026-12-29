import { contextBridge, ipcRenderer } from "electron";

/** The only surface the sandboxed renderer gets. Mirrors `window.openBot` in apps/web. */
contextBridge.exposeInMainWorld("openBot", {
  platform: process.platform,
  getConnection: (): Promise<{ url: string; token: string } | null> =>
    ipcRenderer.invoke("openbot:getConnection"),
  setConnection: (connection: { url: string; token: string } | null): Promise<boolean> =>
    ipcRenderer.invoke("openbot:setConnection", connection),
  /** Gateway URL baked into this build + a device name for pairing requests. */
  getDefaults: (): Promise<{ url: string; deviceName: string } | null> =>
    ipcRenderer.invoke("openbot:getDefaults"),
  /** The app's theme setting, so what the OS draws matches: "system", "light" or "dark". */
  setTheme: (theme: string): Promise<void> => ipcRenderer.invoke("openbot:setTheme", theme),
  /** What's under the window buttons is dark whatever the theme, so they have to be light. */
  setDarkCorner: (dark: boolean): Promise<void> =>
    ipcRenderer.invoke("openbot:setDarkCorner", dark),
  /** Unread count on the Dock / taskbar icon (0 clears it). */
  setBadge: (count: number): Promise<void> => ipcRenderer.invoke("openbot:setBadge", count),
  notify: (notification: { title: string; body: string; threadId: string }): Promise<void> =>
    ipcRenderer.invoke("openbot:notify", notification),
  /** This build's version and the updater's state (Windows builds update; others say "unsupported"). */
  getAppInfo: (): Promise<{ version: string; update: unknown } | null> =>
    ipcRenderer.invoke("openbot:getAppInfo"),
  /** Called whenever the updater's state changes. Returns an unsubscribe. */
  onUpdateState: (listener: (state: unknown) => void): (() => void) => {
    const handler = (_event: unknown, state: unknown) => listener(state);
    ipcRenderer.on("openbot:updateState", handler);
    return () => ipcRenderer.off("openbot:updateState", handler);
  },
  /** Looks for a newer build now. */
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke("openbot:checkForUpdates"),
  /** Downloads the available update, installs it and relaunches. */
  installUpdate: (): Promise<void> => ipcRenderer.invoke("openbot:installUpdate"),
  /** Quick chat window: done (open this chat in the main window) or just hide. */
  quickDone: (threadId: string | null): Promise<void> =>
    ipcRenderer.invoke("openbot:quickDone", threadId),
  quickHide: (): Promise<void> => ipcRenderer.invoke("openbot:quickHide"),
  /** The quick bar was shown (focus its input). Returns an unsubscribe. */
  onQuickShown: (listener: () => void): (() => void) => {
    const handler = () => listener();
    ipcRenderer.on("openbot:quickShown", handler);
    return () => ipcRenderer.off("openbot:quickShown", handler);
  },
  onNavigate: (listener: (direction: "back" | "forward") => void): (() => void) => {
    const handler = (_event: unknown, direction: "back" | "forward") => listener(direction);
    ipcRenderer.on("openbot:navigate", handler);
    return () => ipcRenderer.off("openbot:navigate", handler);
  },
  /** Settings… in the Mac menu bar. */
  onOpenSettings: (listener: () => void): (() => void) => {
    const handler = () => listener();
    ipcRenderer.on("openbot:openSettings", handler);
    return () => ipcRenderer.off("openbot:openSettings", handler);
  },
  /** The main window should open a chat (sent from the quick bar, or a notification clicked). */
  onOpenThread: (listener: (threadId: string) => void): (() => void) => {
    const handler = (_event: unknown, threadId: string) => listener(threadId);
    ipcRenderer.on("openbot:openThread", handler);
    return () => ipcRenderer.off("openbot:openThread", handler);
  },
});
