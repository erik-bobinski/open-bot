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

`pnpm run ready` runs what a change needs of all this before a push ([AGENTS.md](../AGENTS.md)). The parts,
by themselves (GitHub runs all of it too, `checks.yml`):

```sh
pnpm --filter @open-bot/web build && pnpm run verify                 # the web app, in a browser
pnpm --filter @open-bot/desktop exec vp pack && pnpm run verify:desktop   # the desktop app (on Linux: needs `labwc`)
pnpm run verify:older                                                # Stable's app on this gateway
(cd ~/.open-bot/releases/current && pnpm run verify --live)          # the gateway running here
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

## Stable and Nightly

**Versions**: Open Bot has one version, `<major>.<minor>.<commits>`: major and minor come from the
root `package.json`, the last number is the commit count. The gateway and every app are built from the
same commit for every release, so they all say the same number in Settings → About, also when a change
was only in one of them. (The phone app has a second one, the version of what's installed on the phone:
it only goes up when that has to be installed again.)

**Tracks**, like T3 Code's: all work goes to `main`, and a merge there that passes the Checks on GitHub
goes into the next **Nightly**. There's one a day, made at 4 AM on the gateway's machine, unless
nothing that ships has changed (docs and tests don't). To have one now:
`node apps/gateway/src/releases/cli.ts sync --now`. **Stable** only changes when someone says so, and is always a nightly
that has been tried:

```sh
pnpm run release:stable                 # make the newest nightly Stable
pnpm run release:stable 0.3.85          # or an earlier one, which is also how to pull a bad one
node apps/gateway/src/releases/cli.ts status
```

That moves the `stable` branch on GitHub, and makes that version's Mac build the latest release.

**One pick for everything.** Settings → About → Update track, on any device, sets the track of the
gateway, and the apps follow the gateway: each is offered the newest build that isn't newer than the
version the gateway runs. So the gateway always goes first, and no app gets ahead of it. Before it
moves to another version (`apps/gateway/src/releases/move.ts`), the gateway

1. starts that version on a copy of your data and opens every chat (`trial.ts`), which also catches
   going back to a Stable that can't read what Nightly has written;
2. waits for bots that are busy, and once none are, starts nothing new: a message sent just then stays
   in its box, and crons that come due run after the restart;
3. backs up the database to `~/.open-bot/backups` (the last five are kept);
4. restarts, and goes back to where it was if the new version doesn't answer.

**Apps that are behind.** They don't all update at once: a phone can be in a drawer for a week, and
the Mac app is installed by hand. So a gateway has to keep working with the Stable apps, and nothing
becomes a nightly without it: `pnpm run verify:older` reads samples of every message with Stable's
definitions, both ways (`verify/wire.ts`), runs Stable's own app and checks on the new gateway, and
Stable's gateway on data the new one wrote. In practice: new fields are `optionalKey`, new thread
events go in `LATER_EVENTS`, new calls are only used when `ServerInfo` says they're there, and
database changes only add. If a change really can't work with older apps, raise `PROTOCOL_VERSION`
and `OLDEST_PROTOCOL` (`packages/contracts/src/rpc.ts`): those apps then say they need an update, with
a button that gets it, and `verify:older` checks that instead.

Changing the gateway and the apps in one pull request isn't enough by itself: `verify` tries the two
together, and `verify:older` the new gateway with the apps people still have, which don't have that
change. Let the gateway take the old way and the new one, and drop the old way in a later version, once
Stable's apps no longer use it.

### On the gateway's machine

Releases live in `~/.open-bot/releases` (see `layout.ts`), each a checkout with its app built. The
service runs from `current`, with this in
`~/.config/systemd/user/open-bot-gateway.service.d/releases.conf`:

```ini
[Service]
WorkingDirectory=%h/.open-bot/releases/current
ExecStart=
ExecStart=/usr/bin/env node apps/gateway/src/bin.ts serve --host 127.0.0.1 --port 4773
```

`open-bot-releases.service` makes nightlies and moves the gateway. It needs `gh` signed in:

```ini
[Service]
Type=oneshot
WorkingDirectory=%h/.open-bot/releases/nightly
# For the phone app's updates; leave it out without one.
Environment=EXPO_PUBLIC_GATEWAY_URL=https://<your gateway>
ExecStart=/usr/bin/env node apps/gateway/src/releases/cli.ts sync
Nice=10
TimeoutStartSec=45min
```

It runs from `open-bot-releases.timer` (`OnCalendar=*:2/5`, `Persistent=true`), and right away when a
track is picked, from `open-bot-releases.path` (`PathChanged=%h/.open-bot/releases/track.json`).

To set it up, run `cli.ts sync` once from a checkout, point `releases/stable` and `releases/current`
at the version it made, and start the units. A gateway that runs from a checkout of its own works as
before: it has no track, and you update it with `git pull`.

### The desktop apps

Installed apps check the gateway on launch, every 5 minutes and when you switch back to the window;
when it has another build, an update button appears above the sidebar's footer.

**Windows** builds are made on the gateway's machine (about half a minute, no CI). The button
downloads, installs and relaunches.

**macOS** (Apple Silicon) builds need a Mac, so GitHub Actions makes them
(`.github/workflows/desktop.yml`): the gateway's machine asks for one for every version it makes, again
when GitHub had no Mac to spare, and fetches it, some minutes later. They are ad hoc signed: the button
opens the new `.dmg` in your browser. Drag Open Bot to Applications to replace the old one. If macOS
blocks the verified release on first launch, use **System Settings → Privacy & Security → Open
Anyway**.

First install: `<Gateway URL>/downloads/desktop/win/latest.yml` and
`<Gateway URL>/downloads/desktop/mac/latest-mac.yml` name the current build; download it from beside
them.

## iPhone push notifications

Cron news reaches locked or closed iPhones through APNs, sent by the gateway. It needs an Apple
push key on the gateway and a native iPhone build with the push entitlement (app version 0.2.0 and
up). See [push-notifications.md](push-notifications.md).
