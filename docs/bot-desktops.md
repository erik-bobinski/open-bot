# Design: a desktop for each bot

**Built**: own desktops with the per-bot choice, start on
demand / idle stop, copying and resetting, "Keep desktop running", an Open menu (browser, files,
terminal), My desktop held by one bot at a time (`desktopLocks.ts`), and Take control pausing bots
on that desktop (apps renew `computer.control` every 20 s; it lapses after a minute). Not yet:
the desktop switcher and Open menu on the phone.

**It looks and works like a computer.** An empty
headless session was a black screen with nothing to click, so each desktop now runs
[labwc](https://labwc.github.io) (stacking windows with minimize / maximize / close) with XFCE's
wallpaper (`xfdesktop`) and dock (`xfce4-panel`: apps menu, browser, files, terminal, open
windows, clock) on a private session bus. See `desktops/look.ts` for the look. The settings live in
the bot's home, so they're kept by copies and can be changed. The gateway talks to the compositor
over plain Wayland protocols (`desktops/wayland.ts`, `desktops/desktopClient.ts`): it sets the screen size
through wlr-output-management and lists, focuses and closes windows through
wlr-foreign-toplevel-management, so no compositor IPC is needed. Apps are started by the gateway
in the desktop's environment and stopped with it; windows are closed first, so the browser exits
cleanly. Without labwc it falls back to sway (tiled windows, same wallpaper and dock).

How input works on a headless desktop (found while building it): the session has no input
devices, so the compositor's own cursor commands never reach apps. The gateway keeps a virtual pointer
connected per desktop (wlr-virtual-pointer, spoken directly in `desktops/virtualPointer.ts`).

**Typing.** Each desktop also has a virtual keyboard, connected for as long as it runs
(`desktops/virtualKeyboard.ts`): one device with a whole US layout, so every key arrives with its own
key code, modifiers can be held over a click, and a held key repeats. Text becomes the keys a person
would press (`desktops/keyboard.ts`); characters with no key (é, €, 日) borrow a letter's, as on
another country's layout, and emoji are handed to the focused field as an on-screen keyboard would.
The apps and the gateway share one table of keys, `packages/contracts/src/keyboard.ts`.

Don't type with `wtype`, `xdotool` or similar. They make up a keyboard per run and number its keys
from 1, so every single key claims to be Escape and the 14th different letter is Backspace. Chromium
looks at that as well as at the character: `.`, `@`, `-` and the space never arrived, while letters
looked fine. `keyboard.test.ts` fails if one comes back, and `pnpm run verify` types every key and
character on real bot desktops and reads them back from the browser and terminal there.

## Goal

Several bots can use a computer at the same time without fighting over one pointer and keyboard.
Target: people running the gateway on a Linux home server, often one with no monitor.

## Decisions

1. **Choice per bot.** "Can use the computer" becomes **Its own desktop** (default) or **My
   desktop** (the host's live Hyprland session, as today).
2. **Own desktops are headless sessions.** The gateway starts a small headless Wayland
   compositor (`labwc`, or `sway`; headless backend) per bot, default 1920×1080. Each has its own screen,
   pointer and keyboard; screenshots via `grim` against that session's
   `WAYLAND_DISPLAY`, pointer and keyboard via its virtual-input protocols instead of `ydotool` (which
   injects into whichever session is in front). Needs Linux, not Hyprland, and no monitor or GPU.
3. **A desktop is a home folder.** Each desktop session runs with its own `HOME` under the
   gateway's data dir (`<data>/desktops/<botId>/home`): browser profiles and logins, app
   settings, downloads. Apps are installed once on the host and shared. Not a security boundary:
   the bot still runs as the host user.
4. **Copying.** New bot: Desktop = **Empty** or **Copy of [bot]**. Existing bot: **Replace with
   a copy of…** and **Reset to empty** (confirmed; the bot's desktop is stopped first and the
   old folder isn't kept). Copies skip caches and lock files (e.g. Chromium's `Singleton*`).
   Copying duplicates signed-in sessions; a few sites may sign one copy out.
5. **Lifecycle.** Started on demand (a bot's first computer action, or opening its screen);
   stopped after 15 minutes with no computer actions and no viewer. Per-bot **Keep desktop
   running** switch. Files persist; open windows don't (browsers restore their tabs).
6. **Viewing.** The computer button in a bot's chat opens that bot's desktop, with a switcher
   for other bots' desktops and My desktop.
7. **Collisions.** My desktop is held by one bot at a time; another bot's computer tools get
   "in use by [bot], try again shortly". **Take control** pauses the bot on any desktop (its
   actions are refused with "the user has taken control") until **I'm done**. Locks expire at
   the end of the bot's turn or after a minute without computer actions.
8. **Platforms.** Linux only. On macOS or Windows gateways the computer settings say "Needs a
   Linux gateway". The desktop manager sits behind a small interface (start, stop, screenshot,
   input, copy) so a Docker-backed implementation for macOS/Windows can be added later.
