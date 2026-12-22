import type { LaunchApp } from "@open-bot/contracts";

import { which } from "./providers/process.ts";

interface Choice {
  readonly bin: string;
  readonly args: string;
  /** Icon name from the app's .desktop file (for a bot desktop's dock). */
  readonly icon: string;
  /** Preferred on a bot's own desktop, whose dock and menus are XFCE's. */
  readonly xfce?: boolean;
}

/**
 * The computer view's Open menu and a bot desktop's dock: the first installed browser, file
 * manager and terminal. Browsers are told to use Wayland (a bot desktop's X server only starts
 * for X-only apps).
 */
const CHOICES: Record<LaunchApp, ReadonlyArray<Choice>> = {
  browser: [
    {
      bin: "chromium",
      args: "--ozone-platform=wayland --no-first-run --no-default-browser-check",
      icon: "chromium",
    },
    {
      bin: "google-chrome-stable",
      args: "--ozone-platform=wayland --no-first-run",
      icon: "google-chrome",
    },
    { bin: "brave", args: "--ozone-platform=wayland --no-first-run", icon: "brave-browser" },
    { bin: "firefox", args: "", icon: "firefox" },
  ],
  files: [
    { bin: "nautilus", args: "--new-window", icon: "org.gnome.Nautilus" },
    { bin: "thunar", args: "", icon: "org.xfce.thunar", xfce: true },
    { bin: "pcmanfm", args: "", icon: "system-file-manager" },
    { bin: "dolphin", args: "", icon: "system-file-manager" },
  ],
  terminal: [
    { bin: "foot", args: "", icon: "foot" },
    { bin: "xfce4-terminal", args: "", icon: "org.xfce.terminal", xfce: true },
    { bin: "ghostty", args: "", icon: "com.mitchellh.ghostty" },
    { bin: "alacritty", args: "", icon: "Alacritty" },
    { bin: "kitty", args: "", icon: "kitty" },
  ],
};

export type LaunchTarget = "host" | "desktop";

const choiceFor = (app: LaunchApp, target: LaunchTarget): Choice | null => {
  const list =
    target === "desktop"
      ? [...CHOICES[app].filter((c) => c.xfce), ...CHOICES[app].filter((c) => !c.xfce)]
      : CHOICES[app];
  return list.find((c) => which(c.bin)) ?? null;
};

/** The command for `app`, or null if none is installed. */
export const launchCommand = (app: LaunchApp, target: LaunchTarget = "host"): string | null => {
  const found = choiceFor(app, target);
  return found ? `${found.bin} ${found.args}`.trim() : null;
};

/** The command and icon a bot desktop's dock uses for `app`. */
export const dockApp = (app: LaunchApp): { command: string; icon: string } | null => {
  const found = choiceFor(app, "desktop");
  return found ? { command: `${found.bin} ${found.args}`.trim(), icon: found.icon } : null;
};

export const availableApps = (): LaunchApp[] =>
  (Object.keys(CHOICES) as LaunchApp[]).filter((app) => launchCommand(app) !== null);
