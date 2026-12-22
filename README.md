<img src="assets/icon.svg" width="64" height="64" alt="">

# Open Bot

A free, self-hosted home for your AI bots. Run them as "teammates" on your own Linux home server,
using the **Codex**, **Claude Code** or **Antigravity** subscription you already pay for, and
chat with them from your phone, desktop or browser.

- **Bots**: give each one a name, an AI model, a folder to work in and its own instructions.
- **Group chats**: put several bots in one chat. They all read it, answer when they have something to
  add, and hand work to each other with @mentions ([how it works](docs/group-chats.md)).
- **Approvals**: bots ask before running commands or editing files, unless you let them.
- **Memory**: bots remember what you tell them, across chats.
- **Computer**: watch the server's screen, take control of it, or let a bot use it.
- **Cards**: a package on its way, a price drop or a failed build shows as a card with its progress and
  links, not as a paragraph.
- **Apps**: connect MCP servers (GitHub, Notion, a browser, Home Assistant…) that your bots can use.
- **Permission rules**: let bots run what you trust without asking, and never run what you don't.
- **No API keys**: the agents use their normal logins on your server.
- **Private**: everything runs on your server and is shared only with your own devices, over
  [Tailscale](https://tailscale.com).

## What you need

- A Linux machine that stays on (your **gateway**), with Node 26+, pnpm and Tailscale.
- At least one agent, installed and signed in on that machine:
  [Codex](https://github.com/openai/codex) (`codex login`),
  [Claude Code](https://docs.claude.com/en/docs/claude-code) (`claude auth login`) or
  Antigravity (`agy`).
- For the **computer** features (optional; everything else works without them): `grim`,
  `ffmpeg` and `wtype`, plus [labwc](https://labwc.github.io) for bots' **own desktops**
  (headless, no monitor needed; `sway` works too, with tiled windows). With `xfdesktop`,
  `xfce4-panel` and `dbus` installed, each bot's desktop gets a wallpaper and a dock with its
  browser, file manager (`thunar`) and terminal (`xfce4-terminal`).
  On Arch: `pacman -S labwc grim wtype ffmpeg xfdesktop xfce4-panel thunar xfce4-terminal`.
  And/or a [Hyprland](https://hyprland.org) session with `ydotool` to let bots use **your
  desktop**.

## Set up the gateway

```sh
git clone https://github.com/erik-bobinski/open-bot && cd open-bot
pnpm install && pnpm run build
ln -s "$PWD/apps/gateway/dist/bin.mjs" ~/.local/bin/open-bot-gateway
open-bot-gateway setup
```

`setup` checks your machine and tells you what's missing, keeps the gateway running in the
background, shares it on your tailnet, and prints your **Gateway URL**.

## Connect your devices

- **Browser**: open your Gateway URL.
- **Desktop app** (Windows, macOS or Linux): run `pnpm --filter @open-bot/desktop dist` on that
  computer and install what it builds in `apps/desktop/release/`.
- **Phone**: build the app in `apps/mobile` with Expo.

The first time, paste your Gateway URL and tap **Request access**. Approve the code it shows from
the gateway (`open-bot-gateway pair`) or from a device that's already connected (Settings →
Devices).

## Good to know

- Your bots, chats and memories are stored in `~/.open-bot` on the gateway.
- `open-bot-gateway doctor` re-checks your setup and explains how to fix problems.
- How it works: [docs/architecture.md](docs/architecture.md). Building and contributing:
  [docs/development.md](docs/development.md).

## License

[MIT](LICENSE). The font, app logos and terminal come from others:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Open Bot is an independent project, not affiliated with or endorsed by OpenAI, Anthropic, Google or
any other company it mentions. Their names and logos are their trademarks, used here only to say
what Open Bot works with.
