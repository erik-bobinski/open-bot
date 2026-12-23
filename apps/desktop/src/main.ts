import * as NodeFS from "node:fs";
import * as os from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  BrowserWindow,
  Menu,
  Notification,
  app,
  globalShortcut,
  screen,
  ipcMain,
  nativeTheme,
  net,
  protocol,
  safeStorage,
  shell,
} from "electron";
import { autoUpdater } from "electron-updater";

import { parsePlace, placeOn } from "./windowPlace.ts";

/**
 * Thin Electron shell around the web UI. The renderer is sandboxed and talks to the gateway
 * on the home server directly over WebSocket; the main process only stores the connection
 * (token encrypted with the OS keychain via safeStorage), serves the bundled UI from a custom
 * scheme, and shows native notifications.
 */
const SCHEME = "openbot";
/** Baked in at pack time (OPEN_BOT_DEFAULT_URL) so a fresh install knows where its gateway is. */
declare const __OPEN_BOT_DEFAULT_URL__: string;
const DEFAULT_URL =
  process.env.OPEN_BOT_URL ??
  (typeof __OPEN_BOT_DEFAULT_URL__ === "string" ? __OPEN_BOT_DEFAULT_URL__ : "");
const isDev = process.argv.includes("--dev") || process.env.OPEN_BOT_DEV === "1";
const DEV_URL = process.env.OPEN_BOT_DEV_URL ?? "http://localhost:5180";

// No console to write to (started by a program that has since exited): ignore, don't crash.
for (const stream of [process.stdout, process.stderr]) stream?.on?.("error", () => {});

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

interface Connection {
  readonly url: string;
  readonly token: string;
}

const connectionFile = () => NodePath.join(app.getPath("userData"), "connection.json");

/**
 * Where the device token is kept. On macOS we deliberately *don't* use safeStorage: these
 * builds are ad-hoc signed, so every update looks like a different app to the Keychain and
 * macOS re-prompts for "Open Bot Safe Storage" no matter how often you click Always Allow.
 * The token is a per-device credential (revocable in Settings → Devices) in a 0600 file inside
 * the user-only Application Support folder. Elsewhere safeStorage is silent (DPAPI / keyring).
 */
const useKeychain = () => process.platform !== "darwin" && safeStorage.isEncryptionAvailable();

const readConnection = (): Connection | null => {
  try {
    const raw = JSON.parse(NodeFS.readFileSync(connectionFile(), "utf8")) as {
      url: string;
      token: string;
      encrypted: boolean;
    };
    if (!raw.encrypted) return { url: raw.url, token: raw.token };
    // Saved by an older build with safeStorage: decrypt once (one last Keychain prompt on
    // macOS), then re-save in the current format so it never asks again.
    const connection = {
      url: raw.url,
      token: safeStorage.decryptString(Buffer.from(raw.token, "base64")),
    };
    if (!useKeychain()) writeConnection(connection);
    return connection;
  } catch {
    // First launch: honor env so a fresh install can be pre-paired.
    const url = process.env.OPEN_BOT_URL;
    const token = process.env.OPEN_BOT_TOKEN;
    return url && token ? { url, token } : null;
  }
};

const writeConnection = (c: Connection) => {
  const encrypted = useKeychain();
  const token = encrypted ? safeStorage.encryptString(c.token).toString("base64") : c.token;
  NodeFS.mkdirSync(app.getPath("userData"), { recursive: true, mode: 0o700 });
  NodeFS.writeFileSync(connectionFile(), JSON.stringify({ url: c.url, token, encrypted }), {
    mode: 0o600,
  });
  NodeFS.chmodSync(connectionFile(), 0o600);
};

/** The built web UI: packaged into resources/web, or apps/web/dist when run from the repo. */
const webRoot = () =>
  app.isPackaged
    ? NodePath.join(process.resourcesPath, "web")
    : NodePath.resolve(__dirname, "../../web/dist");

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // attachment thumbnails come from the gateway (`/attachments/…`), wherever it lives
  "img-src 'self' data: blob: http: https:",
  "font-src 'self' data:",
  // the gateway lives wherever the user points it (tailnet https/wss, LAN ws)
  "connect-src 'self' ws: wss: http: https:",
].join("; ");

const registerAppProtocol = () => {
  const root = webRoot();
  protocol.handle(SCHEME, async (request) => {
    const { pathname } = new URL(request.url);
    let file = NodePath.normalize(NodePath.join(root, decodeURIComponent(pathname)));
    if (!file.startsWith(root)) return new Response("forbidden", { status: 403 });
    if (!NodeFS.existsSync(file) || NodeFS.statSync(file).isDirectory())
      file = NodePath.join(root, "index.html"); // SPA fallback
    const res = await net.fetch(NodeURL.pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    headers.set("Content-Security-Policy", CSP);
    return new Response(res.body, { status: res.status, headers });
  });
};

/**
 * The app's own Light / Dark / System setting. Menus and dialogs are drawn by the OS, which goes by its
 * own theme unless told otherwise, so the UI passes the setting on. It's kept in a file for the next
 * launch: the window is there before the UI has loaded.
 */
type Theme = "system" | "light" | "dark";
const THEMES: ReadonlyArray<Theme> = ["system", "light", "dark"];
const themeFile = () => NodePath.join(app.getPath("userData"), "theme");
const readTheme = (): Theme => {
  try {
    const saved = NodeFS.readFileSync(themeFile(), "utf8").trim();
    return THEMES.find((t) => t === saved) ?? "system";
  } catch {
    return "system"; // never set
  }
};
/** The page's own background, for the moments before it's painted. */
const windowColor = () => (nativeTheme.shouldUseDarkColors ? "#141414" : "#ffffff");

/** The window's size and place, kept for the next launch. */
const placeFile = () => NodePath.join(app.getPath("userData"), "window.json");
const readPlace = () => {
  try {
    const screens = screen.getAllDisplays().map((display) => display.workArea);
    return placeOn(parsePlace(NodeFS.readFileSync(placeFile(), "utf8")), screens);
  } catch {
    return null; // never saved
  }
};
const savePlace = (win: BrowserWindow) => {
  try {
    const place = { ...win.getNormalBounds(), maximized: win.isMaximized() };
    NodeFS.writeFileSync(placeFile(), JSON.stringify(place));
  } catch {
    // It opens in the usual place next time.
  }
};

const mac = process.platform === "darwin";
/** Set once the app is on its way out: until then, closing the window on a Mac only hides it. */
let quitting = false;

/** The traffic lights sit in the UI's top row (60px), level with its buttons at any zoom. */
const lightsAt = (zoom: number) => ({ x: 16, y: Math.max(6, Math.round(30 * zoom - 7)) });
const placeLights = (win: BrowserWindow) => {
  if (mac) win.setWindowButtonPosition(lightsAt(win.webContents.getZoomFactor()));
};

/**
 * No title bar: the app runs to the top edge, and the OS draws its window buttons over the top right
 * corner, see-through. The web UI keeps that corner free (`--buttons-w` in apps/web/src/index.css) and
 * marks what drags the window. macOS has its own way, below.
 */
const drawsButtons = !mac;
/** The page there is dark whatever the theme (the computer view). */
let darkCorner = false;
const windowButtons = () => ({
  color: "#00000000",
  symbolColor: darkCorner || nativeTheme.shouldUseDarkColors ? "#f0f0f0" : "#1e1e1e",
  height: 50,
});
const paintButtons = () => {
  if (drawsButtons) mainWindow?.setTitleBarOverlay(windowButtons());
};

const createWindow = () => {
  darkCorner = false;
  const place = readPlace();
  const win = new BrowserWindow({
    ...(place
      ? { x: place.x, y: place.y, width: place.width, height: place.height }
      : { width: 1360, height: 880 }),
    minWidth: 380,
    minHeight: 500,
    title: "Open Bot",
    // On macOS the traffic lights sit inside the UI's top row, which it marks as a drag region.
    // With the overlay the page knows how much room they take (env(titlebar-area-x) in index.css).
    ...(mac
      ? {
          titleBarStyle: "hiddenInset" as const,
          titleBarOverlay: true,
          trafficLightPosition: lightsAt(1),
        }
      : { titleBarStyle: "hidden" as const, titleBarOverlay: windowButtons() }),
    backgroundColor: windowColor(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: NodePath.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  const appOrigin = isDev ? originOf(DEV_URL) : `${SCHEME}://app`;
  // Never navigate the app window away from the UI; open links in the real browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (originOf(url) !== appOrigin) {
      event.preventDefault();
      if (/^https?:/.test(url)) void shell.openExternal(url);
    }
  });

  if (place?.maximized) win.maximize();
  // The zoom is remembered too, and comes back with the page.
  win.webContents.on("did-finish-load", () => placeLights(win));
  win.on("close", (event) => {
    savePlace(win);
    // As Mac apps do, it stays in the Dock; the page lives on, so news still gets through.
    if (!mac || quitting) return;
    event.preventDefault();
    if (!win.isFullScreen()) return win.hide();
    win.once("leave-full-screen", () => win.hide());
    win.setFullScreen(false);
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
    // The hidden quick bar must not keep the app alive once its window is gone.
    if (!mac) quickWindow?.destroy();
  });

  void win.loadURL(appUrl());
  return win;
};

/** Node's URL gives custom schemes an opaque ("null") origin, so compare protocol + host. */
const originOf = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
};

const isFromApp = (frameUrl: string | undefined) => {
  if (!frameUrl) return false;
  const origin = originOf(frameUrl);
  return origin === `${SCHEME}://app` || (isDev && origin === originOf(DEV_URL));
};

// ── quick chat ───────────────────────────────────
/**
 * A global shortcut opens a small always-on-top bar to message a bot from anywhere; sending
 * hides it and opens that chat in the main window. Alt+Space, or Ctrl+Alt+Space
 * when something else (PowerToys, say) already has it.
 */
const QUICK_SHORTCUTS = ["Alt+Space", "Control+Alt+Space"];
let quickShortcut: string | null = null;
let mainWindow: BrowserWindow | null = null;
let quickWindow: BrowserWindow | null = null;

const appUrl = (hash = "") => (isDev ? `${DEV_URL}/${hash}` : `${SCHEME}://app/index.html${hash}`);

const createQuickWindow = () => {
  const win = new BrowserWindow({
    width: 680,
    height: 420,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: NodePath.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  win.setAlwaysOnTop(true, "floating");
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.on("blur", () => win.hide());
  void win.loadURL(appUrl("#quick=1"));
  return win;
};

const toggleQuick = () => {
  if (!quickWindow || quickWindow.isDestroyed()) quickWindow = createQuickWindow();
  const win = quickWindow;
  if (win.isVisible()) return win.hide();
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width, height } = display.workArea;
  const [w] = win.getSize();
  win.setPosition(Math.round(x + (width - (w ?? 680)) / 2), Math.round(y + height * 0.22));
  win.show();
  win.focus();
  win.webContents.send("openbot:quickShown");
};

const showMain = () => {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  return mainWindow;
};

/** Tells the main window's page something, once it can hear it. */
const tellMain = (channel: string, ...args: ReadonlyArray<unknown>) => {
  const { webContents } = showMain();
  const send = () => webContents.send(channel, ...args);
  if (webContents.isLoading()) webContents.once("did-finish-load", send);
  else send();
};

/** Shown notifications, until they're dealt with: one that's garbage collected can't be clicked. */
const notifications = new Set<Notification>();

/** The Mac menu bar: Electron's own, plus Settings, and a zoom that keeps the traffic lights level. */
const setMacMenu = () => {
  const zoom = (by: number) => () => {
    if (!mainWindow) return;
    const { webContents } = mainWindow;
    webContents.setZoomLevel(by === 0 ? 0 : webContents.getZoomLevel() + by);
    placeLights(mainWindow);
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: "appMenu",
        submenu: [
          { role: "about" },
          { type: "separator" },
          {
            label: "Settings…",
            accelerator: "Command+,",
            click: () => tellMain("openbot:openSettings"),
          },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "fileMenu" },
      { role: "editMenu" },
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          { label: "Actual Size", accelerator: "Command+0", click: zoom(0) },
          { label: "Zoom In", accelerator: "Command+Plus", click: zoom(0.5) },
          { label: "Zoom Out", accelerator: "Command+-", click: zoom(-0.5) },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
};

const registerQuickShortcut = () => {
  for (const accelerator of QUICK_SHORTCUTS) {
    try {
      if (globalShortcut.register(accelerator, toggleQuick)) {
        quickShortcut = accelerator;
        return;
      }
    } catch {
      // not supported here (e.g. Wayland without portal): try the next
    }
  }
};

// ── updates (Windows) ────────────────────────────────────────────────────────
/**
 * Installed Windows builds update from the gateway they're paired with, which builds them itself
 * (apps/gateway/scripts/desktop-builds.mjs) on two tracks: nightly gets every change, stable the
 * nightlies that have been tried. This looks for a build on launch, every 5 minutes and when the
 * window is focused. Like T3 Code, nothing downloads on its own: the UI shows an update button, and
 * pressing it downloads, installs and relaunches. No GitHub token.
 */
type UpdateTrack = "stable" | "nightly";
const UPDATE_FEEDS: Record<UpdateTrack, string> = {
  stable: "/downloads/desktop/win",
  nightly: "/downloads/desktop/nightly/win",
};
const trackFile = () => NodePath.join(app.getPath("userData"), "update-track");
const readTrack = (): UpdateTrack => {
  try {
    return NodeFS.readFileSync(trackFile(), "utf8").trim() === "nightly" ? "nightly" : "stable";
  } catch {
    return "stable"; // never changed
  }
};
/**
 * macOS builds use an ad hoc signature. The update button checks `latest-mac.yml` and opens
 * the new build's download in the browser for manual installation.
 */
const MAC_FEED = "/downloads/desktop/mac";

type UpdateState =
  | { readonly status: "unsupported" }
  | { readonly status: "idle"; readonly checkedAt: number | null }
  | { readonly status: "checking" }
  | {
      readonly status: "available";
      readonly version: string;
      /** Older than this build: what the track you switched to is on. */
      readonly older?: boolean;
      /** macOS: where to download it (opened in the browser); absent = installs itself. */
      readonly download?: string;
    }
  | { readonly status: "downloading"; readonly version: string; readonly percent: number }
  | { readonly status: "installing"; readonly version: string }
  | { readonly status: "error"; readonly message: string };

/** Only Windows builds have tracks; there's one macOS build. */
const hasTracks = () => app.isPackaged && process.platform === "win32";
const updatesSupported = () =>
  app.isPackaged && (process.platform === "win32" || process.platform === "darwin");

/** "0.2.30" > "0.2.9", numerically per part. */
const newer = (a: string, b: string) => {
  const pa = a.split(/[.+-]/).map(Number);
  const pb = b.split(/[.+-]/).map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
};

/** macOS: read latest-mac.yml from the gateway; a newer build becomes a download link. */
const checkMac = async (gateway: string): Promise<UpdateState> => {
  const res = await net.fetch(`${gateway}${MAC_FEED}/latest-mac.yml`, { cache: "no-store" });
  if (res.status === 404) return { status: "idle", checkedAt: Date.now() }; // none published yet
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const version = /^version:\s*['"]?([^'"\s]+)/m.exec(text)?.[1];
  const files = [...text.matchAll(/^\s*-?\s*url:\s*['"]?([^'"\s]+)/gm)].map((m) => m[1]!);
  const file = files.find((f) => f.endsWith(".dmg")) ?? files[0];
  if (!version || !file || !newer(version, app.getVersion()))
    return { status: "idle", checkedAt: Date.now() };
  return {
    status: "available",
    version,
    download: `${gateway}${MAC_FEED}/${encodeURIComponent(file)}`,
  };
};
let updateState: UpdateState = updatesSupported()
  ? { status: "idle", checkedAt: null }
  : { status: "unsupported" };

const setUpdateState = (next: UpdateState) => {
  updateState = next;
  for (const win of BrowserWindow.getAllWindows())
    win.webContents.send("openbot:updateState", updateState);
};

const checkWindows = async (url: string): Promise<UpdateState> => {
  autoUpdater.setFeedURL({ provider: "generic", url });
  try {
    const result = await autoUpdater.checkForUpdates();
    const version = result?.updateInfo.version;
    if (version && result.isUpdateAvailable)
      return { status: "available", version, older: newer(app.getVersion(), version) };
  } catch (error) {
    // Nothing on this track yet.
    if ((error as { code?: string }).code !== "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND") throw error;
  }
  return { status: "idle", checkedAt: Date.now() };
};

const checkForUpdates = async () => {
  if (!updatesSupported()) return;
  if (["checking", "downloading", "installing"].includes(updateState.status)) return;
  const connection = readConnection();
  if (!connection) return;
  setUpdateState({ status: "checking" });
  try {
    if (process.platform === "darwin") return setUpdateState(await checkMac(connection.url));
    // Again if the track changes while asking: the answer was about the other one.
    let track: UpdateTrack;
    let next: UpdateState;
    do {
      track = readTrack();
      next = await checkWindows(`${connection.url}${UPDATE_FEEDS[track]}`);
    } while (track !== readTrack());
    setUpdateState(next);
  } catch (error) {
    setUpdateState({ status: "error", message: (error as Error).message.split("\n")[0] ?? "" });
  }
};

const downloadAndInstall = async () => {
  if (updateState.status !== "available") return;
  const { version, download } = updateState;
  if (download) {
    void shell.openExternal(download);
    return;
  }
  setUpdateState({ status: "downloading", version, percent: 0 });
  try {
    await autoUpdater.downloadUpdate();
    setUpdateState({ status: "installing", version });
    autoUpdater.quitAndInstall(true, true); // silent install, then relaunch
  } catch (error) {
    setUpdateState({ status: "error", message: (error as Error).message.split("\n")[0] ?? "" });
  }
};

const startUpdates = () => {
  if (!updatesSupported()) return;
  if (process.platform === "win32") setUpWindowsUpdater();
  // latest.yml is a few hundred bytes from your own gateway, so check often: soon after launch,
  // every 5 minutes, and when you come back to the window (at most once a minute).
  let lastCheck = 0;
  const check = (minGapMs: number) => {
    if (Date.now() - lastCheck < minGapMs) return;
    lastCheck = Date.now();
    void checkForUpdates();
  };
  setTimeout(() => check(0), 10_000);
  setInterval(() => check(0), 5 * 60_000);
  app.on("browser-window-focus", () => check(60_000));
};

const setUpWindowsUpdater = () => {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  // Switching from nightly to stable goes back to the stable build.
  autoUpdater.allowDowngrade = true;
  // Its default logger writes to the console on every check. Started by another program whose
  // console has since closed, that write fails (EPIPE) and Windows shows an error dialog.
  autoUpdater.logger = null;
  autoUpdater.on("error", () => {}); // reported through the promises above
  autoUpdater.on("download-progress", (p) => {
    if (updateState.status === "downloading")
      setUpdateState({ ...updateState, percent: Math.round(p.percent) });
  });
};

const start = () => {
  registerAppProtocol();
  if (mac) setMacMenu();

  nativeTheme.themeSource = readTheme();
  nativeTheme.on("updated", () => {
    mainWindow?.setBackgroundColor(windowColor());
    paintButtons();
  });
  ipcMain.handle("openbot:setDarkCorner", (event, dark: unknown) => {
    if (!isFromApp(event.senderFrame?.url)) return;
    darkCorner = dark === true;
    paintButtons();
  });
  ipcMain.handle("openbot:setTheme", (event, value: unknown) => {
    const theme = THEMES.find((t) => t === value);
    if (!isFromApp(event.senderFrame?.url) || !theme || theme === readTheme()) return;
    NodeFS.writeFileSync(themeFile(), theme);
    nativeTheme.themeSource = theme;
  });

  ipcMain.handle("openbot:getAppInfo", (event) =>
    isFromApp(event.senderFrame?.url)
      ? {
          version: app.getVersion(),
          update: updateState,
          track: hasTracks() ? readTrack() : null,
          quickShortcut,
        }
      : null,
  );
  ipcMain.handle("openbot:setUpdateTrack", (event, track: unknown) => {
    if (!isFromApp(event.senderFrame?.url) || !hasTracks()) return;
    if (track !== "stable" && track !== "nightly") return;
    if (["downloading", "installing"].includes(updateState.status)) return;
    NodeFS.writeFileSync(trackFile(), track);
    void checkForUpdates();
  });
  ipcMain.handle("openbot:quickDone", (event, threadId: unknown) => {
    if (!isFromApp(event.senderFrame?.url)) return;
    quickWindow?.hide();
    if (typeof threadId === "string") tellMain("openbot:openThread", threadId);
  });
  ipcMain.handle("openbot:quickHide", (event) => {
    if (isFromApp(event.senderFrame?.url)) quickWindow?.hide();
  });
  ipcMain.handle("openbot:checkForUpdates", async (event) => {
    if (isFromApp(event.senderFrame?.url)) await checkForUpdates();
  });
  ipcMain.handle("openbot:installUpdate", async (event) => {
    if (isFromApp(event.senderFrame?.url)) await downloadAndInstall();
  });

  ipcMain.handle("openbot:getConnection", (event) =>
    isFromApp(event.senderFrame?.url) ? readConnection() : null,
  );
  ipcMain.handle("openbot:setConnection", (event, c: Connection | null) => {
    if (!isFromApp(event.senderFrame?.url)) return false;
    if (c === null) {
      NodeFS.rmSync(connectionFile(), { force: true });
      return true;
    }
    if (typeof c?.url !== "string" || typeof c?.token !== "string") return false;
    writeConnection({ url: c.url.trim().replace(/\/+$/, ""), token: c.token.trim() });
    return true;
  });
  ipcMain.handle("openbot:getDefaults", (event) =>
    isFromApp(event.senderFrame?.url)
      ? {
          url: DEFAULT_URL,
          deviceName: `${os.hostname().replace(/\.local$/, "")} (Open Bot desktop)`,
        }
      : null,
  );
  ipcMain.handle("openbot:setBadge", (event, count: unknown) => {
    if (!isFromApp(event.senderFrame?.url)) return;
    const n =
      typeof count === "number" && Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
    app.setBadgeCount(n); // Dock badge on macOS, launcher count on Linux (Unity API)
  });
  ipcMain.handle("openbot:notify", (event, n: Record<"title" | "body" | "threadId", unknown>) => {
    if (!isFromApp(event.senderFrame?.url) || !Notification.isSupported()) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win?.isFocused() && win.isVisible() && !win.isMinimized()) return; // only nag when you're elsewhere
    const notification = new Notification({ title: String(n.title), body: String(n.body) });
    notifications.add(notification);
    notification.on("close", () => notifications.delete(notification));
    notification.on("click", () => {
      notifications.delete(notification);
      if (typeof n.threadId === "string") tellMain("openbot:openThread", n.threadId);
      else showMain();
    });
    notification.show();
  });

  showMain();
  registerQuickShortcut();
  startUpdates();
  app.on("second-instance", showMain);
  // The Dock icon. The quick bar activates the app as well: that isn't asking for the window.
  app.on("activate", () => {
    if (!quickWindow?.isVisible()) showMain();
  });
};

// One app per data folder: starting it again brings the window up. (`--dev` can run beside it.)
if (isDev || app.requestSingleInstanceLock()) void app.whenReady().then(start);
else app.quit();

app.on("before-quit", () => {
  quitting = true;
});
app.on("will-quit", () => globalShortcut.unregisterAll());

app.on("window-all-closed", () => {
  if (!mac) app.quit();
});
