# open-bot architecture

Open Bot gives you AI "teammates" that run on a computer you can watch and take over, on hardware
you already own: an always-on machine at home (the **gateway host**). The agents are the ones you
already pay for: **Codex** (ChatGPT plan), **Claude Code** (claude.ai plan) and **Antigravity**
(Google login). No API keys are involved.

## The pieces

| What      | How                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------- |
| Computer  | The gateway host: your own Linux box with its real files, CLIs and logins                                                 |
| Bots      | `Bot` = name + avatar + provider + model + cwd + instructions + runtime mode; `Thread`s under each bot                    |
| Apps      | An Electron app, a phone app and any browser on the tailnet, talking **Effect RPC over WebSocket** to the gateway         |
| Sync      | Per-thread event log with monotonic `seq`; `threads.subscribe(afterSeq)` replays, sends `Synchronized`, then streams live |
| Approvals | `ApprovalRequested` → **Allow once / Allow for session / Deny**; any connected client can answer                          |
| Screen    | `computer.screen` stream (grim JPEG frames) + `computer.input` (hyprctl/ydotool), with a view-only mode by default        |
| Terminal  | `terminal.start` PTY streams + the agents' own shell tools                                                                |
| Models    | **You** choose the provider and model for each bot, and each one uses that provider's subscription                        |

## Topology

```
 laptop / desktop / phone                         gateway host (home server, Hyprland, always on)
 ┌───────────────────────────────┐                ┌──────────────────────────────────────────────┐
 │ Electron app (apps/desktop)   │                │ open-bot gateway  (apps/gateway, :4773)       │
 │  └ sandboxed renderer =       │  wss over      │  ├ HTTP: /health, static UI (apps/web/dist)   │
 │    apps/web (React)           │  Tailscale ──► │  ├ /ws  Effect RPC (token + protocol check)   │
 │ or any browser → same UI      │  Serve (TLS)   │  ├ Orchestrator ─ Store (sqlite, event log)   │
 └───────────────────────────────┘                │  │   └ adapters ─► codex app-server (JSON-RPC)│
                                                  │  │               ─► claude (Agent SDK)        │
                                                  │  │               ─► agy acp (ACP)             │
                                                  │  ├ Computer: grim / hyprctl / ydotool         │
                                                  │  └ Terminals: node-pty                        │
                                                  └──────────────────────────────────────────────┘
```

- The gateway binds `127.0.0.1` only. Tailscale Serve terminates TLS and limits access to your
  tailnet. The pairing token is the second factor.
- The agent's loop, files, shells and logins are all **on the gateway host**. Client devices are only
  windows into it, as with T3 Code's remote environments.

## Repo layout (mirrors T3 Code)

```
packages/contracts   Effect Schema domain + events + RpcGroup (the whole wire protocol, no build step)
apps/gateway         Effect v4 server: config, store, orchestrator, provider adapters, computer, terminals
apps/web             React 19 UI (Vite+, Tailwind 4, zustand, xterm.js), Effect RpcClient
apps/desktop         Electron 45 shell: openbot:// protocol, device token storage, notifications
```

Tooling follows T3 Code. **Vite+ (`vp`)** runs dev, build, pack (tsdown), test (vitest), lint
(oxlint) and fmt (oxfmt), with **pnpm** catalogs underneath. **Effect 4.1.5** provides services
(`Context.Service`, plus a `make`/`layer` per module), Schema, RPC, the HTTP router, the CLI and
`NodeRuntime.runMain`. `effect-tsgo` (TS 7 with the Effect language service) typechecks.

## Gateway internals

- **`GatewayConfig`**: host, port, data dir (`~/.open-bot`) and pairing token. The token is in
  `~/.open-bot/token`, mode 0600, generated on first run; read it with `open-bot-gateway token`.
- **`Store`**: `node:sqlite` holds three tables: `bots`, `threads` and the append-only
  `thread_events(thread_id, seq, event JSON)`. On restart, threads stuck in running/waiting are
  reset to idle, since their provider processes are gone.
- **`Orchestrator`**:
  - Turns `threads.send` into a provider turn (one at a time per thread), running each turn in a
    `FiberSet` owned by the layer scope.
  - Persists normalized events. `AssistantDelta` is ephemeral: broadcast, never stored.
  - Derives thread status (running, waiting, idle, error) and fans out to per-thread and
    activity `PubSub`s.
  - Brokers approvals: each request becomes a pending promise keyed by `requestId`, and the first
    client to answer resolves it. Interrupt, session close or deletion auto-denies whatever is
    still pending.
  - Keeps provider sessions alive between turns. After a gateway restart or a bot edit, they
    **resume** from the stored provider session id: Codex `thread/resume`, Claude `resume`, ACP
    `session/load`.
  - Each agent keeps its **own** session in a chat (`agent_sessions`): one can't open another's. When
    a bot's model moves to another agent, that one is told the chat so far ahead of the next message,
    and when it moves back the first resumes its session and is told what it missed (`catchUp.ts`).
    The same goes for a session that's gone. None of it shows in the chat.
  - A **reaction** of the user's reaches the bot by itself, 1.2 s after the last tap (so a slip or a
    change of mind doesn't): in the turn it's in, or in one of its own. There it can act (👍 on an
    offer is a yes), answer, or reply `NO_REPLY`, which is kept out of the chat. In a group it goes to
    the bot whose message it is.
- **Provider adapters** are the imperative edge, a small Promise-based `AgentAdapter` interface
  that the Effect runtime wraps:

  | Provider    | Transport                                                                                       | Auth                          | Approvals                                                                  |
  | ----------- | ----------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------- |
  | Codex       | `codex app-server`, JSON-RPC/stdio                                                              | `~/.codex` ChatGPT login      | `item/commandExecution/requestApproval`, `item/fileChange/requestApproval` |
  | Claude      | `@anthropic-ai/claude-agent-sdk` `query()` with streaming input, using **your** `claude` binary | `~/.claude` claude.ai login   | `canUseTool`                                                               |
  | Antigravity | `agy acp`, ACP JSON-RPC 2.0/stdio                                                               | Google login (run `agy` once) | `session/request_permission`                                               |

  Children run with a scrubbed environment (no `ANTHROPIC_*`, `OPENAI_*` or `CLAUDE_CONFIG_DIR`),
  so a stray API key or proxy can't override the subscription. Use `OPEN_BOT_CLAUDE_CONFIG_DIR`
  or `OPEN_BOT_CODEX_HOME` to opt into a different login on purpose, and
  `OPEN_BOT_ANTHROPIC_BASE_URL` + `OPEN_BOT_ANTHROPIC_AUTH_TOKEN` to send Claude through a proxy.
  Claude Code can't tell its limits then; to have them in Settings → Usage, point
  `OPEN_BOT_CLAUDE_USAGE` at a program that prints them (`providers/claudeUsage.ts` has the format).

  The ACP adapter is generic. Gemini CLI, `codex-acp` and `claude-agent-acp`
  all speak ACP, so each could be added by changing one command line.

- **Runtime modes** map to each provider's own policy:

  | Mode              | Codex                            | Claude              | ACP                             |
  | ----------------- | -------------------------------- | ------------------- | ------------------------------- |
  | approval-required | `untrusted` + `workspace-write`  | `default`           | ask on every permission request |
  | auto-accept-edits | `on-request` + `workspace-write` | `acceptEdits`       | auto-allow `edit`/`read` kinds  |
  | full-access       | `never` + `danger-full-access`   | `bypassPermissions` | auto-allow everything           |

- **`Computer`** controls the gateway host's live Hyprland session (a real or headless output):
  - frames come from `grim -t jpeg -s <scale> -o <output> -`;
  - the pointer is moved with `hyprctl dispatch movecursor`;
  - clicks and wheel go through `ydotool` (the user's `ydotoold` socket);
  - typing and key combos go through a virtual keyboard with a real layout
    (`desktops/virtualKeyboard.ts`; see "Typing" in [bot-desktops.md](bot-desktops.md)).

  When the gateway runs as a systemd service, it discovers the Hyprland instance and Wayland
  socket from `$XDG_RUNTIME_DIR`.

- **`Terminals`**: a `node-pty` login shell that lives exactly as long as its `terminal.start`
  stream subscription.

## Features

- **Look:** the colours are tokens in `apps/web/src/index.css`, and for the phone in
  `apps/mobile/scripts/themeTokens.mjs`. The bots' avatars are drawn in
  `packages/client/src/avatarArt.tsx`.
- **Knowledge:** a bot's page (Settings / Knowledge) shows its memory: Profile is the shared
  notes about you, Rules are its own. `memory.list/save/update/forget`.
- **Library:** the details pane lists every file attached in a bot's chats (`library.list`).
- **Permission rules** (Settings → Permissions): Never ask / Always deny patterns, kept in
  `GatewaySettings.rules` and matched in `contracts/rules.ts` before a card is shown. A deny rule
  matches anywhere. An allow rule has to cover the whole command, and each one in a chain
  (`git status` doesn't allow `git status; rm -rf ~`), going by what the agent will run
  (`ApprovalRequest.asks`), never by the bot's own words. The gateway sends what "Always allow" would
  add along with the card.
- **A message arrives once**: apps give each one an id (`threads.send`). If the connection drops
  halfway it still goes all the way to the bot, and the same id again isn't a second message. An app
  that finds it in the chat after reconnecting empties the message box.
- **Connect apps:** MCP servers (a command on the gateway, or an HTTP URL) that every bot, or
  the bots you pick, gets on all three providers (`apps/gateway/src/apps.ts`). `apps.check`
  test-starts one and lists its tools. A chat restarts onto a changed set of apps at its next
  message.
- **Cards:** a bot shows things with a state (a delivery, a price, a build) with its `show_card`
  tool: a source with its logo, a title, a badge, steps, facts, rows, a trend line and links
  (`packages/contracts/src/cards.ts` checks them). The chat draws the card from the tool call's
  reply, so there's no event for it and older apps just list it as a step. Logos are the sites' own
  icons, fetched and kept by the gateway (`GET /site-icon/:site`, public sites only).
- **Usage** (Settings → Usage): Codex's 5-hour and weekly limits and daily tokens
  (`account/rateLimits/read`, `account/usage/read`), and each bot's turns per day.
- **Quick chat** (desktop): Alt+Space (or Ctrl+Alt+Space) opens a small always-on-top bar to
  message a bot; sending opens that chat in the main window.
- **Vault** (Settings → Vault): logins (name, site, username, password, notes) and secrets (an
  env-var-style name, a value, notes) that bots use without seeing them (`apps/gateway/src/vault.ts`).
  - **Storage:** `~/.open-bot/vault.json`, mode 0600 and written atomically. It's separate from
    the SQLite file the bots' memory server opens. `vault.list` returns no values;
    `vault.reveal` backs the editor's eye button. An empty value on an edit keeps the saved one.
  - **Bots:** the open-memory server's `vault_list` (names, sites and usernames) and
    `vault_use(name)`. These go through `POST /api/vault`, so the gateway does the work. Unless
    the item has **Bots can use without asking** on, each use shows an approval card (Allow
    once / Allow for this chat / Deny). Permission rules don't answer these cards, so a broad
    `git` rule can't hand out a `GITHUB_TOKEN`.
  - **Values:** they're written like `request_secret`'s, as 0600 files in the runtime dir that go
    when the turn ends. The bot gets only the paths, plus the username in clear for a login.
  - **Masking:** values from this turn, and any saved value of 8 or more characters, are masked
    (`••••••`) in every event.
  - **In the chat:** each use shows a quiet "Used vault item · name" line. The memory preamble
    tells bots to check the vault before asking for a credential. `smoke.ts --vault` checks the
    whole flow.

## Long-term memory

Every bot has memory; there's nothing to configure.

- **What it holds:** durable notes such as preferences, standing rules, facts, decisions and
  short dated work notes. They survive chat resets and gateway restarts. A few facts about the
  user (name, time zone, how they like to work) are shared by all of their bots.
- **Storage:** a `memories` table in the gateway's SQLite file. Each bot keeps at most 200
  notes, plus 50 shared, each at most 500 characters. When a bot is over its cap, the notes it
  touched least recently are dropped.
- **Writing:** bots save on their own through the `open-memory` MCP server
  (`open-bot-gateway mcp-memory --bot <id>`). It's attached to every session on all three
  providers and its tools never ask for approval. The tools are `memory_save` (with `shared` for
  facts about the user), `memory_search`, `memory_list`, `memory_update` and `memory_forget`.
  The bot id is bound on the command line, so a model can't reach another bot's notes.
- **Recall:** every session opens with a preamble that explains how to use memory and includes a
  digest of up to about 2.4 KB of the most recent notes. Claude gets it through
  `systemPrompt.append`, Codex through `developerInstructions` (on start and resume), and ACP
  through its first prompt. Everything else is a `memory_search` away.
- **Managing it:** you ask the bot ("what do you remember?", "forget that"). The transcript
  shows saves, updates and forgets as quiet "Remembered · …" lines, and reads fold into the
  activity list.
- **Safety:** text that looks like a credential is refused: keys, tokens, JWTs, private keys,
  card numbers and `password:` pairs. Deleting a bot deletes its notes; shared facts stay.

## Attachments

`threads.send` takes optional `attachments` (base64; up to 25 MB each and 10 per message).

- **Storage:** the gateway saves them under `~/.open-bot/attachments/<threadId>/`, records
  references (not bytes) on the `UserMessage` event, and serves them back at
  `GET /attachments/:threadId/:id?token=…` for thumbnails and downloads.
- **How each provider gets them:**

  | Provider | Images (png/jpeg/gif/webp)                   | Other files                  |
  | -------- | -------------------------------------------- | ---------------------------- |
  | Claude   | base64 image blocks; PDFs as document blocks | listed by path in the prompt |
  | Codex    | `localImage` paths                           | listed by path in the prompt |
  | ACP      | image blocks, when the agent supports them   | listed by path in the prompt |

  The agents run on the same machine, so they can read any file directly.

- **Lifecycle:** messages queued during a turn carry their attachments along. Deleting a chat or
  a bot deletes its files.

## Live screen and remote control

**Video.** `GET /stream/screen` is a dedicated binary WebSocket with token auth; it doesn't go
through RPC. The pipeline:

- `grim -t ppm` takes a raw screencopy in about 18 ms. grim's own scaling plus JPEG takes about
  120 ms, so avoid it.
- Frames go into one long-lived `ffmpeg`, using `h264_nvenc` (`-tune ull -zerolatency`, CBR,
  one-second GOP, AUD), or `libx264` ultrafast/zerolatency as the fallback.
- The output is split into Annex-B access units and sent as `[flags][au]` frames, after a JSON
  config message.
- The client decodes with WebCodecs `VideoDecoder` (`optimizeForLatency`) and paints only the
  newest frame on each `requestAnimationFrame`.
- Backlog on either side drops frames up to the next keyframe rather than adding latency.
- Measured on a home server: 1080p at about 28 fps / 6 Mbps, and 720p at about 37 fps; capture is the
  limit. Clients without WebCodecs fall back to JPEG snapshots over RPC.

**Input.** Events are applied strictly in order, one at a time:

- Pointer moves go straight over Hyprland's IPC socket, about 1 ms each.
- Button down/up and raw evdev key down/up go through `ydotoold`, so drags and held modifiers
  work exactly like local hardware. For example, super+drag moves windows.
- On a Mac, ⌘ is sent as Ctrl and Control as Super.
- A key that types something else on your keyboard than on a US one (another layout, an accent,
  Caps Lock) is sent as its character, so what arrives is what you typed.
- `ReleaseAll` lifts anything still held when control ends, the window blurs, or the gateway
  stops.

## Computer use (bots driving the desktop)

A bot with **Can use the computer** turned on gets the `open-computer` MCP server. That server
is `open-bot-gateway mcp-computer`, a stdio child each CLI launches itself:

| Provider | How it's attached                           |
| -------- | ------------------------------------------- |
| Claude   | `mcpServers`                                |
| Codex    | `mcp_servers.open_computer.*` thread config |
| ACP      | `session/new.mcpServers`                    |

Tools:

| Tool                                                 | What it does                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------------- |
| `computer_screenshot`                                | JPEG downscaled to ≤1280 px wide; later coordinates are in this image's space |
| `computer_windows`                                   | Lists windows via `hyprctl clients`                                           |
| `computer_click`, `computer_move`, `computer_scroll` | Pointer actions                                                               |
| `computer_type`, `computer_key`                      | Text and key chords, as real key presses                                      |
| `computer_focus_window`                              | Focuses a window                                                              |
| `computer_launch`                                    | Starts an app via `hl.dsp.exec_cmd`                                           |

Approvals come from each provider's own flow, so they look the same as any other tool approval
in the UI:

| Provider | How it asks                                                                    |
| -------- | ------------------------------------------------------------------------------ |
| Claude   | `canUseTool`; screenshot and windows are pre-allowed because they're read-only |
| Codex    | `mcpServer/elicitation/request`, mapped to an approval card                    |
| ACP      | `session/request_permission`                                                   |

Requests are handled one at a time, in order, so a click always uses the scale of the
screenshot taken just before it.

Hyprland 0.56 uses a Lua config, which changes the dispatcher syntax. The gateway sends the Lua
form first (`hl.dsp.cursor.move{…}`) and falls back to the classic `dispatch movecursor`.

## Security model

- Network: tailnet only, via Tailscale Serve with no Funnel; the gateway listens on loopback.
- App: every `/ws` upgrade needs a token, checked with a constant-time compare; a protocol
  mismatch gets a 426. Static assets and `/downloads` are public on the tailnet but useless
  without a token.
  - **Owner token**: lives in `~/.open-bot/token`, mode 0600, and never leaves the host.
  - **Device tokens**: come from pairing. The device calls `POST /api/pair/request`; you approve
    the code it shows with `open-bot-gateway pair approve <code>` or from a paired client; the
    device then picks up its token once from `GET /api/pair/status`. Only SHA-256 hashes are
    stored, and you can revoke each device.
- Electron:
  - the renderer is sandboxed (`contextIsolation`, no node integration);
  - the per-device token is encrypted with `safeStorage` on Windows and Linux. On macOS it's a
    0600 file in Application Support instead: ad-hoc signed builds make the Keychain re-prompt
    after every update. The token can be revoked in Settings → Devices;
  - IPC only answers frames from the app origin;
  - CSP is set on the custom scheme, and external links open in the system browser.
- The bots have real power on the gateway host: a new one gets **full-access** and can work anywhere
  on it, as the user the gateway runs as. They're there to get on with things. A folder is where a
  bot starts, not a limit. One that should ask has its own setting; permission rules only reach those,
  since a bot with full access never asks.

## Roadmap

1. **Webhook triggers for crons**: crons run on schedules today
   (`cronSchedule.ts`, the `cron_*` bot tools, Bot details → Crons); events like a webhook
   call could trigger them too.
2. **Bot-to-bot**: a `bots` MCP server exposing `list`, `send_prompt` and `await_turn`, so a
   "chief of staff" bot can delegate to specialist bots.
3. **Desktops as nodes**: the Electron app optionally registers its own machine (shell and
   screen) with the gateway over the same socket, so a bot on the gateway host can act on your laptop
   with per-call consent. It needs explicit
   opt-in per machine.
4. Phone: the UI already works in mobile Safari over the tailnet. Push notifications would need
   a small relay or ntfy.
5. Richer streaming: Codex `outputDelta`/reasoning deltas, file diffs rendered with a diff
   viewer, steering a running turn (`turn/steer`).
