# Development and releases

## Working on Open Bot

| Path                 | What                                                                   |
| -------------------- | ---------------------------------------------------------------------- |
| `packages/contracts` | Effect Schema types and the RPC group (the wire protocol)              |
| `apps/gateway`       | Effect v4 server: agents, event log, approvals, memory, remote control |
| `apps/web`           | React UI, served by the gateway and loaded by the desktop app          |
| `apps/desktop`       | Electron shell                                                         |

The tooling matches T3 Code: **Vite+** (`vp`) on top of **pnpm** catalogs, Effect 4, and
`effect-tsgo` for typechecking.

```sh
pnpm run typecheck && pnpm run lint && pnpm run test
node apps/gateway/src/bin.ts serve --port 4774 --data-dir /tmp/open-bot-dev   # gateway from source
pnpm --filter @open-bot/web dev                                                # UI with HMR
```

Then the real apps, a few seconds each (GitHub runs all of this on every push, `checks.yml`):

```sh
pnpm --filter @open-bot/web build && pnpm run verify                 # the web app, in a browser
pnpm --filter @open-bot/desktop exec vp pack && pnpm run verify:desktop   # the desktop app (on Linux: needs `labwc`)
pnpm run verify -- --live                                            # the gateway running here, after a deploy
```

`verify` starts a gateway with sample chats and checks what's on screen in dark and light: add a
check there (`apps/gateway/verify/verify.mjs`) with every visible change. Its screenshots are in
`verify-output/`. It also types every key and character on real bot desktops
(`apps/gateway/verify/keyboard.ts`; needs `labwc` or `sway`, and is skipped without).
Bots on Codex answer there through a stand-in (`apps/gateway/verify/standInAgent.mjs`), so checks can
include what a bot does without using a subscription.

Smoke tests against a running gateway:

```sh
node apps/gateway/scripts/smoke.ts http://127.0.0.1:4773 "$(open-bot-gateway token)" codex claude
node apps/gateway/scripts/smoke-switch.ts http://127.0.0.1:4773 "$(open-bot-gateway token)" codex claude  # one chat, two agents
node apps/gateway/scripts/smoke-computer.ts http://127.0.0.1:4773 "$(open-bot-gateway token)"
```

## Versions and desktop updates

**Versions**: Open Bot has one version, `<major>.<minor>.<commits>`: major and minor come from
the root `package.json` (bump them when cutting a release), the last number is the commit count,
so every push is a higher version. The gateway, web app and desktop builds all report it in
Settings → About. Apps and the gateway update separately, so their numbers can differ; if they
can't work together, connecting fails with a message saying which one to update.

**Update tracks**: the Windows app follows one of two, picked in Settings → About → Update track.

- **Nightly** gets every change. The `open-bot-desktop-nightly` timer on the gateway host looks at
  `main` every 15 minutes and, when the desktop app, web UI or shared packages changed, builds the
  installer right there (about half a minute, no CI) into
  `~/.open-bot/downloads/desktop/nightly/win`.
- **Stable** gets nightlies that have been tried. Promoting one copies it, so it's the same file:

```sh
node apps/gateway/scripts/desktop-builds.mjs status            # what each track is on
pnpm run release:stable                                        # the newest nightly
pnpm run release:stable 0.2.61                                 # or one of the last three
```

An app that switches to a track with an older build offers to go back to it, so promoting an
earlier version is also how to pull a bad one.

Installed apps check the gateway on launch, every 5 minutes and when you switch back to the window;
when their track has another build, an update button appears above the sidebar's footer. It
downloads, installs and relaunches.

The timer runs this service (`~/.config/systemd/user/open-bot-desktop-nightly.service`):

```ini
[Service]
Type=oneshot
WorkingDirectory=%h/code/open-bot
ExecStart=/usr/bin/env node apps/gateway/scripts/desktop-builds.mjs nightly
Nice=10
```

**macOS** (Apple Silicon) builds need a Mac, so GitHub Actions makes them for every push to `main` that
changes the app (`.github/workflows/desktop.yml`), on one track. The `open-bot-desktop-sync` timer mirrors the newest
`desktop-v*` release into `~/.open-bot/downloads/desktop/mac` with that machine's `gh` login. The
builds are ad hoc signed: the update button opens the new `.dmg` in your browser. Drag Open Bot to
Applications to replace the old one. If macOS blocks the verified release on first launch, use
**System Settings → Privacy & Security → Open Anyway**.

First install: download `<Gateway URL>/downloads/desktop/win/Open-Bot-Setup-<version>.exe` or
`<Gateway URL>/downloads/desktop/mac/Open-Bot-<version>-arm64.dmg` (the current version is in
`latest.yml` / `latest-mac.yml` next to it).

## iPhone push notifications

Cron news reaches locked or closed iPhones through APNs, sent by the gateway. It needs an Apple
push key on the gateway and a native iPhone build with the push entitlement (app version 0.2.0 and
up). See [push-notifications.md](push-notifications.md).
