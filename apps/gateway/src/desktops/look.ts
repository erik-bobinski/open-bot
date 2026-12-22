import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { LaunchApp } from "@open-bot/contracts";

import { dockApp, START_MAXIMIZED } from "../launchApps.ts";

/**
 * What a bot's desktop looks like: a soft grey wallpaper, a dark dock along the
 * bottom (apps menu, browser, files and terminal, open windows, the clock), and windows that
 * move, minimize, maximize and close like any computer's. labwc draws the windows; XFCE's
 * desktop (xfdesktop) and panel (xfce4-panel) draw the wallpaper and dock.
 *
 * The compositor's files live beside the bot's home and are rewritten on every start. The XFCE
 * and GTK settings live in the home, so whoever uses the desktop can change them; they're
 * rewritten only when LOOK_VERSION changes.
 */
export const LOOK_VERSION = 1;

const write = (path: string, content: string) => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true, mode: 0o700 });
  NodeFS.writeFileSync(path, content);
};

const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** labwc's config folder for one desktop (`labwc -C <dir>`). */
export function writeCompositorFiles(
  configDir: string,
  opts: { readonly sessionFile: string; readonly terminal: string | null },
) {
  write(
    NodePath.join(configDir, "rc.xml"),
    `<?xml version="1.0"?>
<!-- Written by the Open Bot gateway for this bot's desktop; rewritten on each start. -->
<labwc_config>
  <core>
    <decoration>server</decoration>
    <gap>0</gap>
  </core>
  <placement>
    <policy>cascade</policy>
  </placement>
  <theme>
    <cornerRadius>10</cornerRadius>
    <dropShadows>yes</dropShadows>
    <maximizedDecoration>titlebar</maximizedDecoration>
    <titlebar>
      <layout>icon:iconify,max,close</layout>
      <showTitle>yes</showTitle>
    </titlebar>
    <font place="ActiveWindow"><name>Adwaita Sans</name><size>10</size><weight>bold</weight></font>
    <font place="InactiveWindow"><name>Adwaita Sans</name><size>10</size><weight>bold</weight></font>
    <font place="MenuHeader"><name>Adwaita Sans</name><size>10</size><weight>bold</weight></font>
    <font place="MenuItem"><name>Adwaita Sans</name><size>10</size></font>
    <font place="OnScreenDisplay"><name>Adwaita Sans</name><size>11</size></font>
  </theme>
  <focus>
    <followMouse>no</followMouse>
    <raiseOnFocus>no</raiseOnFocus>
  </focus>
  <desktops number="1" />
  <keyboard>
    <default />${
      opts.terminal
        ? `
    <keybind key="W-Return"><action name="Execute" command="${xml(opts.terminal)}" /></keybind>
    <keybind key="C-A-t"><action name="Execute" command="${xml(opts.terminal)}" /></keybind>`
        : ""
    }
  </keyboard>
  <mouse>
    <default />
  </mouse>
  <windowRules>
    <!-- Browsers open full size: easier to read in a screenshot. Chromium does so itself (START_MAXIMIZED). -->
    <windowRule identifier="chromium*" type="normal"><action name="Maximize" /></windowRule>
    <windowRule identifier="google-chrome*" type="normal"><action name="Maximize" /></windowRule>
    <windowRule identifier="brave*" type="normal"><action name="Maximize" /></windowRule>
    <windowRule identifier="firefox" type="normal"><action name="Maximize" /></windowRule>
  </windowRules>
</labwc_config>
`,
  );
  // Dark titlebars and menus that sit well on the light wallpaper.
  write(
    NodePath.join(configDir, "themerc-override"),
    `border.width: 1
padding.width: 8
padding.height: 6
window.titlebar.padding.width: 6
window.titlebar.padding.height: 2
window.label.text.justify: center
window.active.title.bg.color: #2a2a2d
window.inactive.title.bg.color: #3b3b3f
window.active.border.color: #2a2a2d
window.inactive.border.color: #46464b
window.active.label.text.color: #f4f4f5
window.inactive.label.text.color: #a9a9ae
window.active.button.unpressed.image.color: #e8e8ea
window.inactive.button.unpressed.image.color: #9b9ba1
window.button.width: 30
window.button.height: 24
window.button.spacing: 2
window.button.hover.bg.color: #ffffff1f
window.button.hover.bg.corner-radius: 6
window.active.shadow.size: 36
window.inactive.shadow.size: 24
window.active.shadow.color: #00000059
window.inactive.shadow.color: #00000038
menu.border.width: 1
menu.border.color: #46464b
menu.items.bg.color: #2a2a2d
menu.items.text.color: #ececee
menu.items.active.bg.color: #3a6fe0
menu.items.active.text.color: #ffffff
menu.items.padding.x: 10
menu.items.padding.y: 5
menu.separator.color: #46464b
menu.title.bg.color: #2a2a2d
menu.title.text.color: #ffffff
osd.bg.color: #2a2a2d
osd.border.color: #46464b
osd.border.width: 1
osd.label.text.color: #ececee
osd.window-switcher.style-classic.item.active.bg.color: #3a6fe0
`,
  );
  // labwc runs this once it's ready: tell the gateway where the session is.
  write(
    NodePath.join(configDir, "autostart"),
    `printf "%s %s\\n" "$WAYLAND_DISPLAY" "$DISPLAY" > '${opts.sessionFile.replace(/'/g, "")}'\n`,
  );
}

const DOCK: ReadonlyArray<{ app: LaunchApp; name: string; comment: string }> = [
  { app: "browser", name: "Browser", comment: "Browse the web" },
  { app: "files", name: "Files", comment: "Browse the file system" },
  { app: "terminal", name: "Terminal", comment: "Use the command line" },
];

const property = (name: string, type: string, value: string | number | boolean) =>
  `<property name="${name}" type="${type}" value="${xml(String(value))}"/>`;

/** The XFCE and GTK settings in the bot's home: written for a new desktop or a new look. */
export function writeHomeFiles(home: string) {
  const config = NodePath.join(home, ".config");
  const wallpaper = NodePath.join(home, ".local/share/backgrounds/open-bot.svg");
  const marker = NodePath.join(config, "open-bot-desktop.json");
  const desktopXml = NodePath.join(config, "xfce4/xfconf/xfce-perchannel-xml/xfce4-desktop.xml");
  let version = 0;
  try {
    version = Number(JSON.parse(NodeFS.readFileSync(marker, "utf8")).look) || 0;
  } catch {
    // a new desktop, or one from before the look was set
  }
  // A copy of another bot's desktop still points at that bot's wallpaper: repoint it.
  const pointsHere = (() => {
    try {
      return NodeFS.readFileSync(desktopXml, "utf8").includes(home);
    } catch {
      return false;
    }
  })();
  if (!NodeFS.existsSync(wallpaper)) write(wallpaper, WALLPAPER);
  chromiumFlags(NodePath.join(config, "chromium-flags.conf"));
  if (version >= LOOK_VERSION && pointsHere) return;

  {
    // xfdesktop: just the wallpaper (no desktop icons).
    const workspace = `<property name="workspace0" type="empty">
            ${property("color-style", "int", 0)}
            ${property("image-style", "int", 5)}
            ${property("last-image", "string", wallpaper)}
          </property>`;
    write(
      desktopXml,
      `<?xml version="1.0" encoding="UTF-8"?>
<channel name="xfce4-desktop" version="1.0">
  <property name="backdrop" type="empty">
    <property name="screen0" type="empty">
      <property name="monitorHEADLESS-1" type="empty">
        ${workspace}
      </property>
      <property name="monitor0" type="empty">
        ${workspace}
      </property>
    </property>
    ${property("single-workspace-mode", "bool", true)}
    ${property("single-workspace-number", "int", 0)}
  </property>
  <property name="desktop-icons" type="empty">
    ${property("style", "int", 0)}
  </property>
  <property name="desktop-menu" type="empty">
    ${property("show", "bool", true)}
  </property>
</channel>
`,
    );
  }
  if (version >= LOOK_VERSION) return;

  // The dock: [ apps menu · browser · files · terminal | open windows ] centered, clock right.
  const launchers = DOCK.map((d) => ({ ...d, entry: dockApp(d.app) })).filter((d) => d.entry);
  const plugins: string[] = [];
  const add = (body: string) => {
    plugins.push(body);
    return plugins.length;
  };
  const ids: number[] = [];
  ids.push(
    add(`value="separator">${property("expand", "bool", true)}${property("style", "uint", 0)}`),
  );
  ids.push(
    add(
      `value="applicationsmenu">${property("show-button-title", "bool", false)}${property("button-icon", "string", "org.xfce.panel.applicationsmenu")}${property("show-tooltips", "bool", true)}`,
    ),
  );
  for (const l of launchers) {
    const id = add(
      `value="launcher"><property name="items" type="array"><value type="string" value="${l.app}.desktop"/></property>`,
    );
    ids.push(id);
    write(
      NodePath.join(config, `xfce4/panel/launcher-${id}/${l.app}.desktop`),
      [
        "[Desktop Entry]",
        "Version=1.0",
        "Type=Application",
        `Name=${l.name}`,
        `Comment=${l.comment}`,
        `Exec=${l.entry!.command}`,
        `Icon=${l.entry!.icon}`,
        "Terminal=false",
        "StartupNotify=false",
        "",
      ].join("\n"),
    );
  }
  ids.push(add(`value="separator">${property("style", "uint", 1)}`));
  ids.push(
    add(
      `value="tasklist">${property("show-labels", "bool", false)}${property("flat-buttons", "bool", true)}${property("grouping", "uint", 0)}${property("show-handle", "bool", false)}${property("middle-click", "uint", 1)}`,
    ),
  );
  ids.push(
    add(`value="separator">${property("expand", "bool", true)}${property("style", "uint", 0)}`),
  );
  ids.push(
    add(
      `value="clock">${property("mode", "uint", 2)}${property("digital-layout", "uint", 3)}${property("digital-time-format", "string", "%a %b %-d   %-I:%M %p")}${property("digital-time-font", "string", "Adwaita Sans 10")}`,
    ),
  );
  ids.push(add(`value="separator">${property("style", "uint", 0)}`));
  write(
    NodePath.join(config, "xfce4/xfconf/xfce-perchannel-xml/xfce4-panel.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<channel name="xfce4-panel" version="1.0">
  ${property("configver", "int", 2)}
  <property name="panels" type="array">
    <value type="int" value="1"/>
    ${property("dark-mode", "bool", true)}
    <property name="panel-1" type="empty">
      ${property("position", "string", "p=10;x=0;y=0")}
      ${property("length", "uint", 100)}
      ${property("position-locked", "bool", true)}
      ${property("size", "uint", 44)}
      ${property("icon-size", "uint", 26)}
      ${property("background-style", "uint", 1)}
      <property name="background-rgba" type="array">
        <value type="double" value="0.105882"/>
        <value type="double" value="0.105882"/>
        <value type="double" value="0.113725"/>
        <value type="double" value="0.94"/>
      </property>
      <property name="plugin-ids" type="array">
        ${ids.map((id) => `<value type="int" value="${id}"/>`).join("\n        ")}
      </property>
    </property>
  </property>
  <property name="plugins" type="empty">
    ${plugins.map((p, i) => `<property name="plugin-${i + 1}" type="string" ${p}</property>`).join("\n    ")}
  </property>
</channel>
`,
  );

  // Apps: Adwaita dark, with every titlebar button (GTK and Chromium read the layout here).
  const gtk = `[Settings]
gtk-theme-name=Adwaita-dark
gtk-icon-theme-name=Adwaita
gtk-cursor-theme-name=Adwaita
gtk-font-name=Adwaita Sans 10
gtk-decoration-layout=icon:minimize,maximize,close
gtk-application-prefer-dark-theme=1
`;
  write(NodePath.join(config, "gtk-3.0/settings.ini"), gtk);
  write(NodePath.join(config, "gtk-4.0/settings.ini"), gtk);
  // GNOME-style settings (the session reads them from this file, GSETTINGS_BACKEND=keyfile):
  // the dark preference that Chromium and websites follow, through the portal.
  write(
    NodePath.join(config, "glib-2.0/settings/keyfile"),
    `[org/gnome/desktop/interface]
color-scheme='prefer-dark'
gtk-theme='Adwaita-dark'
icon-theme='Adwaita'
cursor-theme='Adwaita'
font-name='Adwaita Sans 10'

[org/gnome/desktop/wm/preferences]
button-layout='icon:minimize,maximize,close'
`,
  );
  // The menu's Web Browser / File Manager / Terminal Emulator entries open the dock's apps.
  const helper = (app: LaunchApp) => dockApp(app)?.command.split(" ")[0] ?? "";
  write(
    NodePath.join(config, "xfce4/helpers.rc"),
    `WebBrowser=${helper("browser")}\nFileManager=${helper("files")}\nTerminalEmulator=${helper("terminal")}\n`,
  );
  // Menu entries that do nothing on a bot's desktop (no mail app, no session to log out of).
  for (const id of ["xfce4-mail-reader", "xfce4-session-logout", "xfce-settings-manager"])
    write(
      NodePath.join(home, `.local/share/applications/${id}.desktop`),
      "[Desktop Entry]\nType=Application\nName=Hidden\nNoDisplay=true\nHidden=true\n",
    );
  // File pickers and the light/dark setting come from GTK's portal (not the host desktop's).
  write(NodePath.join(config, "xdg-desktop-portal/portals.conf"), "[preferred]\ndefault=gtk\n");
  // Roomier first windows for the file manager and terminal (they remember changes).
  writeIfMissing(
    NodePath.join(config, "xfce4/xfconf/xfce-perchannel-xml/thunar.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<channel name="thunar" version="1.0">
  ${property("last-window-width", "int", 1180)}
  ${property("last-window-height", "int", 740)}
  ${property("last-window-maximized", "bool", false)}
  ${property("last-view", "string", "ThunarIconView")}
</channel>
`,
  );
  writeIfMissing(
    NodePath.join(config, "xfce4/xfconf/xfce-perchannel-xml/xfce4-terminal.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<channel name="xfce4-terminal" version="1.0">
  ${property("misc-default-geometry", "string", "110x32")}
  ${property("font-use-system", "bool", false)}
  ${property("font-name", "string", "Monospace 11")}
  ${property("color-background", "string", "#1e1e20")}
  ${property("color-foreground", "string", "#e6e6e8")}
  ${property("misc-menubar-default", "bool", false)}
</channel>
`,
  );
  chromiumSystemTitlebar(NodePath.join(config, "chromium/Default/Preferences"));
  // The usual folders, so the file manager doesn't open on an empty home.
  for (const name of ["Desktop", "Documents", "Downloads", "Pictures"])
    NodeFS.mkdirSync(NodePath.join(home, name), { recursive: true, mode: 0o700 });
  write(marker, `${JSON.stringify({ look: LOOK_VERSION })}\n`);
}

const writeIfMissing = (path: string, content: string) => {
  if (!NodeFS.existsSync(path)) write(path, content);
};

/**
 * For every Chromium start, from the dock, a terminal, a link or a bot: fill the screen and skip the
 * first-run screens. The session has no keyring, so passwords are stored by Chromium itself. Desktops
 * from before a flag was here get it too; other lines in the file stay.
 */
function chromiumFlags(path: string) {
  let lines: string[] = [];
  try {
    lines = NodeFS.readFileSync(path, "utf8").split("\n").filter(Boolean);
  } catch {
    // a new desktop
  }
  const missing = CHROMIUM_FLAGS.filter((flag) => !lines.includes(flag));
  if (missing.length) write(path, `${[...lines, ...missing].join("\n")}\n`);
}
const CHROMIUM_FLAGS = [
  "--ozone-platform=wayland",
  "--no-first-run",
  "--no-default-browser-check",
  "--password-store=basic",
  "--hide-crash-restore-bubble",
  START_MAXIMIZED,
];

/**
 * Chromium draws its own title bar unless told otherwise, and on this desktop it came out pale
 * with no window buttons: use the desktop's title bar, like every other window. (Chromium isn't
 * running yet when the desktop starts, so its settings file can be edited.)
 */
function chromiumSystemTitlebar(prefsPath: string) {
  let prefs: Record<string, unknown> = {};
  try {
    prefs = JSON.parse(NodeFS.readFileSync(prefsPath, "utf8")) as Record<string, unknown>;
  } catch {
    // a new profile
  }
  prefs.browser = { ...(prefs.browser as object | undefined), custom_chrome_frame: false };
  write(prefsPath, JSON.stringify(prefs));
}

/** A soft grey wallpaper with a light swoosh. */
export const WALLPAPER = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#e4e5e8"/>
      <stop offset="0.55" stop-color="#c9cbd0"/>
      <stop offset="1" stop-color="#b1b4ba"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.78" cy="0.82" r="0.6">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="band" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.9"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0.15"/>
    </linearGradient>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="28"/></filter>
    <filter id="softer" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="70"/></filter>
    <filter id="edge" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3"/></filter>
  </defs>
  <rect width="1920" height="1080" fill="url(#bg)"/>
  <rect width="1920" height="1080" fill="url(#glow)"/>
  <path d="M-80 -60 C 420 260, 760 520, 1160 760 S 1800 1100, 2000 1160 L 2000 1300 L -80 1300 Z" fill="#9a9ea6" opacity="0.4" filter="url(#softer)"/>
  <path d="M120 -80 C 520 300, 880 600, 1300 820 S 1900 1080, 2050 1120" fill="none" stroke="url(#band)" stroke-width="90" filter="url(#soft)"/>
  <path d="M60 -80 C 470 300, 840 610, 1270 840 S 1880 1110, 2050 1160" fill="none" stroke="#ffffff" stroke-opacity="0.7" stroke-width="4" filter="url(#edge)"/>
  <path d="M-40 -40 C 380 330, 720 640, 1150 880 S 1760 1140, 1960 1200" fill="none" stroke="#8d9198" stroke-opacity="0.35" stroke-width="10" filter="url(#soft)"/>
</svg>
`;
