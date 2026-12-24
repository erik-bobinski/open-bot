import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

import { AVATAR_COLOR_NAMES, AVATAR_SHAPES, CREATURES } from "./looks.ts";

export * from "./looks.ts";

/** The coding-agent CLIs the gateway can drive with the host's own subscription logins. */
export const ProviderKind = Schema.Literals(["codex", "claude", "antigravity"]);
export type ProviderKind = typeof ProviderKind.Type;

/**
 * How much a bot may do without asking.
 * - `approval-required`: every command / edit outside the sandbox asks first.
 * - `auto-accept-edits`: file edits are fine, commands still ask.
 * - `full-access`: never asks (the provider's yolo / bypass mode).
 */
export const RuntimeMode = Schema.Literals([
  "approval-required",
  "auto-accept-edits",
  "full-access",
]);
export type RuntimeMode = typeof RuntimeMode.Type;

/**
 * How hard the agent thinks. Claude takes all five; Codex tops out at `xhigh` (`max` is sent as
 * `xhigh`); Antigravity has no setting. `null` on a bot means the model's own default.
 */
export const ReasoningEffort = Schema.Literals(["low", "medium", "high", "xhigh", "max"]);
export type ReasoningEffort = typeof ReasoningEffort.Type;

export const ProviderModel = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  /** What the provider uses when a bot's model is "Default". */
  isDefault: Schema.Boolean,
});
export type ProviderModel = typeof ProviderModel.Type;

export const ProviderStatus = Schema.Struct({
  kind: ProviderKind,
  label: Schema.String,
  /** The CLI was found on the gateway host. */
  installed: Schema.Boolean,
  version: Schema.NullOr(Schema.String),
  /** `null` when the gateway can't tell without spending tokens. */
  authenticated: Schema.NullOr(Schema.Boolean),
  /** Plan / account / login hint, shown in the UI. Never a secret. */
  detail: Schema.String,
  models: Schema.Array(ProviderModel),
});
export type ProviderStatus = typeof ProviderStatus.Type;

export type AvatarShape = (typeof AVATAR_SHAPES)[number];

/**
 * `shape` if it's one of ours. Any other (one this version doesn't have, from an older app or
 * database) becomes a creature, always the same one for the same `seed`.
 */
export const knownShape = (shape: string, seed = shape): AvatarShape => {
  const known = AVATAR_SHAPES.find((s) => s === shape);
  if (known) return known;
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return CREATURES[Math.abs(h) % CREATURES.length]!;
};
export const AvatarShape = Schema.String.pipe(
  Schema.decodeTo(Schema.Literals(AVATAR_SHAPES), {
    decode: SchemaGetter.transform((shape: string) => knownShape(shape)),
    encode: SchemaGetter.transform((shape: AvatarShape): string => shape),
  }),
);

export const AvatarColor = Schema.Literals(AVATAR_COLOR_NAMES);
export type AvatarColor = typeof AvatarColor.Type;

export const Avatar = Schema.Struct({ shape: AvatarShape, color: AvatarColor });
export type Avatar = typeof Avatar.Type;

/**
 * Which computer a bot uses (docs/bot-desktops.md): `own` is a headless desktop of its own on the
 * gateway (Linux), `mine` is the host's live desktop (Hyprland).
 */
export const ComputerDesktop = Schema.Literals(["own", "mine"]);
export type ComputerDesktop = typeof ComputerDesktop.Type;

/** A named agent persona: one provider + model + working directory + rules. */
export const Bot = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  avatar: Avatar,
  provider: ProviderKind,
  model: Schema.NullOr(Schema.String),
  cwd: Schema.String,
  instructions: Schema.String,
  runtimeMode: RuntimeMode,
  /** Give the bot computer-use tools (screenshot, click, type, windows) for the host desktop. */
  computerUse: Schema.Boolean,
  computerDesktop: ComputerDesktop,
  /** Its own desktop stays up instead of stopping after 15 idle minutes. */
  keepDesktopRunning: Schema.Boolean,
  /** Reasoning level; null = the model's default. */
  reasoningEffort: Schema.NullOr(ReasoningEffort),
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
});
export type Bot = typeof Bot.Type;

export const BotInput = Schema.Struct({
  name: Schema.String,
  avatar: Avatar,
  provider: ProviderKind,
  model: Schema.NullOr(Schema.String),
  cwd: Schema.String,
  instructions: Schema.String,
  runtimeMode: RuntimeMode,
  computerUse: Schema.Boolean,
  /** Optional so older apps can still save; left out = keep the current one. */
  computerDesktop: Schema.optionalKey(ComputerDesktop),
  keepDesktopRunning: Schema.optionalKey(Schema.Boolean),
  /** Optional so apps from before the setting can still save; left out = keep the current one. */
  reasoningEffort: Schema.optionalKey(Schema.NullOr(ReasoningEffort)),
});
export type BotInput = typeof BotInput.Type;

export const ThreadStatus = Schema.Literals(["idle", "running", "waiting", "error"]);
export type ThreadStatus = typeof ThreadStatus.Type;

export const Thread = Schema.Struct({
  id: Schema.String,
  botId: Schema.String,
  title: Schema.String,
  status: ThreadStatus,
  /** Provider-side session/thread id used to resume after a gateway restart. */
  providerSessionId: Schema.NullOr(Schema.String),
  lastMessagePreview: Schema.String,
  lastSeq: Schema.Finite,
  /**
   * The newest event that matters to the user: unread dots and notifications follow this, not
   * `lastSeq`, so a cron run with nothing to report passes unnoticed. Absent from older gateways.
   */
  lastVisibleSeq: Schema.optionalKey(Schema.Finite),
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
});
export type Thread = typeof Thread.Type;

// ── group chats ─────────────────────────────────────
/** Most bots in one group: every bot reads each message. */
export const MAX_GROUP_BOTS = 6;
/**
 * A member's whole reply when it has nothing to add: it read the messages and stays quiet, and
 * nothing shows in the chat.
 */
export const GROUP_SILENT = "NO_REPLY";

/**
 * What a member is doing right now. Every turn starts as `reading` (it may end there, silently);
 * `working` once it uses a tool, `typing` once it writes a reply, `waiting` on your approval.
 */
export const GroupPhase = Schema.Literals(["reading", "working", "typing", "waiting"]);
export type GroupPhase = typeof GroupPhase.Type;
export const GroupTurn = Schema.Struct({
  botId: Schema.String,
  phase: GroupPhase,
  /** The tool it's running, if any (a ToolCall's kind and title). */
  tool: Schema.NullOr(Schema.Struct({ kind: Schema.String, title: Schema.String })),
});
export type GroupTurn = typeof GroupTurn.Type;

export const GroupInput = Schema.Struct({
  /** Empty: called after its members. */
  name: Schema.String,
  /** What the group is for; its bots read it. */
  description: Schema.String,
  /** Null: its members' avatars, clustered. */
  avatar: Schema.NullOr(Avatar),
  memberIds: Schema.Array(Schema.String),
});
export type GroupInput = typeof GroupInput.Type;

/**
 * A chat with the user and several bots. Its id works wherever a thread id does (`threads.send`,
 * `threads.subscribe`, attachments…); its events say which bot they're from (`botId`).
 */
export const Group = Schema.Struct({
  id: Schema.String,
  ...GroupInput.fields,
  lastMessagePreview: Schema.String,
  /** The bot that sent the last message; null when it was the user (or there's none yet). */
  lastSpeakerId: Schema.NullOr(Schema.String),
  lastSeq: Schema.Finite,
  lastVisibleSeq: Schema.Finite,
  /** Members in a turn right now. */
  turns: Schema.Array(GroupTurn),
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
});
export type Group = typeof Group.Type;

/**
 * A scheduled job a bot set up when asked: at each run the gateway sends
 * `instruction` into the bot's chat. Bots create, change and delete them with their cron tools.
 */
export const Cron = Schema.Struct({
  id: Schema.String,
  botId: Schema.String,
  name: Schema.String,
  /** Five-field cron expression, e.g. "0 *\/4 * * *". */
  schedule: Schema.String,
  /** The schedule in words, e.g. "Every 4 hours". */
  when: Schema.String,
  timezone: Schema.String,
  instruction: Schema.String,
  active: Schema.Boolean,
  createdAt: Schema.Finite,
  nextRunAt: Schema.NullOr(Schema.Finite),
  lastRunAt: Schema.NullOr(Schema.Finite),
});
export type Cron = typeof Cron.Type;

/**
 * A cron run's whole reply when there's nothing worth telling the user: the run stays out of
 * the chat (no reply, no unread dot, no notification) and its history says "Nothing to report".
 */
export const CRON_SILENT = "NOTHING_TO_REPORT";

export const CronRunStatus = Schema.Literals(["running", "done", "failed"]);
export type CronRunStatus = typeof CronRunStatus.Type;

/** One run of a cron (the 20 most recent are kept). */
export const CronRun = Schema.Struct({
  id: Schema.String,
  cronId: Schema.String,
  /** "schedule" or "test". */
  trigger: Schema.String,
  startedAt: Schema.Finite,
  finishedAt: Schema.NullOr(Schema.Finite),
  status: CronRunStatus,
  /** The start of the bot's reply, or why it failed. */
  summary: Schema.String,
});
export type CronRun = typeof CronRun.Type;

export const CronWithRuns = Schema.Struct({ ...Cron.fields, runs: Schema.Array(CronRun) });
export type CronWithRuns = typeof CronWithRuns.Type;

/**
 * One long-term memory note. `botId` null: a shared
 * fact about the user that every bot sees (Profile); otherwise the bot's own note (Rules).
 */
export const MemoryNote = Schema.Struct({
  id: Schema.String,
  botId: Schema.NullOr(Schema.String),
  body: Schema.String,
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
});
export type MemoryNote = typeof MemoryNote.Type;

/**
 * A connected app: an MCP server every bot (or the chosen ones) gets
 * next to its own tools. `stdio` runs `command args` on the gateway host with `env`; `http`
 * talks to `url` with `headers`.
 */
export const AppTransport = Schema.Literals(["stdio", "http"]);
export type AppTransport = typeof AppTransport.Type;

export const AppInput = Schema.Struct({
  name: Schema.String,
  /** The catalog entry it was set up from (for its icon and help), if any. */
  catalogId: Schema.NullOr(Schema.String),
  transport: AppTransport,
  command: Schema.String,
  args: Schema.Array(Schema.String),
  url: Schema.String,
  env: Schema.Record(Schema.String, Schema.String),
  headers: Schema.Record(Schema.String, Schema.String),
  enabled: Schema.Boolean,
  /** null = every bot. */
  botIds: Schema.NullOr(Schema.Array(Schema.String)),
});
export type AppInput = typeof AppInput.Type;

export const AppConnection = Schema.Struct({
  id: Schema.String,
  ...AppInput.fields,
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
});
export type AppConnection = typeof AppConnection.Type;

/** What a test start of an app found: its tools, or why it didn't start. */
export const AppCheck = Schema.Struct({
  ok: Schema.Boolean,
  tools: Schema.Array(Schema.Struct({ name: Schema.String, description: Schema.String })),
  error: Schema.NullOr(Schema.String),
});
export type AppCheck = typeof AppCheck.Type;

/** Whether an app is on for a bot. */
export const appAppliesTo = (app: AppConnection, botId: string): boolean =>
  app.enabled && (app.botIds === null || app.botIds.includes(botId));

/** One subscription limit window (Codex's 5-hour and weekly limits). */
export const UsageWindow = Schema.Struct({
  label: Schema.String,
  usedPercent: Schema.Finite,
  /** ms; null when unknown. */
  resetsAt: Schema.NullOr(Schema.Finite),
});
export const AgentUsage = Schema.Struct({
  kind: ProviderKind,
  label: Schema.String,
  /** Plan name, e.g. "plus"; null when the agent doesn't say. */
  plan: Schema.NullOr(Schema.String),
  windows: Schema.Array(UsageWindow),
  /** Tokens per day (YYYY-MM-DD), recent days, when the agent reports them. */
  daily: Schema.Array(Schema.Struct({ date: Schema.String, tokens: Schema.Finite })),
  /** Why there's nothing to show (not reported, not signed in…). */
  note: Schema.NullOr(Schema.String),
});
export type AgentUsage = typeof AgentUsage.Type;
/** The Usage page: each agent's subscription limits and each bot's activity. */
export const UsageReport = Schema.Struct({
  agents: Schema.Array(AgentUsage),
  /** Turns per bot per day over the last 14 days (dates YYYY-MM-DD, local to the gateway). */
  bots: Schema.Array(
    Schema.Struct({
      botId: Schema.String,
      days: Schema.Array(Schema.Struct({ date: Schema.String, turns: Schema.Finite })),
    }),
  ),
});
export type UsageReport = typeof UsageReport.Type;

/** What happens when you message a bot while it's working. */
export const MidTurnMode = Schema.Literals(["steer", "queue"]);
export type MidTurnMode = typeof MidTurnMode.Type;

/**
 * A permission rule (Settings → Permissions): `allow` = Never ask (approve on its own), `deny` =
 * Always deny. Matched against what bots ask to do (see rules.ts).
 */
export const PermissionRule = Schema.Struct({
  id: Schema.String,
  action: Schema.Literals(["allow", "deny"]),
  pattern: Schema.String,
  createdAt: Schema.Finite,
});
export type PermissionRule = typeof PermissionRule.Type;

/** Gateway-wide Open Bot settings (Settings → Chat). */
export const GatewaySettings = Schema.Struct({
  /**
   * `steer`: the message joins the turn that's running (the bot sees it at its next step), on
   * agents that support it (Claude, Codex); otherwise it waits. `queue`: it waits for the turn
   * to end and goes as the next one.
   */
  midTurn: MidTurnMode,
  /** Permission rules; absent from older gateways (and left alone when an older app saves). */
  rules: Schema.optionalKey(Schema.Array(PermissionRule)),
});
export type GatewaySettings = typeof GatewaySettings.Type;

/** Nightly: every change that passed the checks, once a day. Stable: the nightly that was last made Stable. */
export const Track = Schema.Literals(["stable", "nightly"]);
export type Track = typeof Track.Type;

/** Settings → About → Update track. */
export const Updates = Schema.Struct({
  track: Track,
  /** The version each track is on; null when there's none yet. */
  stable: Schema.NullOr(Schema.String),
  nightly: Schema.NullOr(Schema.String),
  /** Why the other track can't be picked now, when it can't. */
  blocked: Schema.NullOr(Schema.String),
  /** The gateway is on its way to another version, waiting for these bots to finish. */
  moving: Schema.NullOr(
    Schema.Struct({ to: Schema.String, waitingFor: Schema.Array(Schema.String) }),
  ),
  /** What went wrong the last time it tried. */
  problem: Schema.NullOr(Schema.String),
});
export type Updates = typeof Updates.Type;

export const ServerInfo = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  /** Whether bots can have desktops of their own here, and why not (absent from older gateways). */
  botDesktops: Schema.optionalKey(
    Schema.Struct({ available: Schema.Boolean, detail: Schema.String }),
  ),
  /** Git commit the gateway is running (it runs from a checkout), when known. */
  commit: Schema.optionalKey(Schema.String),
  /** That commit's time (ms). */
  committedAt: Schema.optionalKey(Schema.Finite),
  /** The releases it follows (absent when it runs from a checkout someone updates by hand). */
  track: Schema.optionalKey(Track),
  /** It can look through messages: `threads.search` (absent from older gateways). */
  search: Schema.optionalKey(Schema.Boolean),
  hostname: Schema.String,
  platform: Schema.String,
  defaultCwd: Schema.String,
});
export type ServerInfo = typeof ServerInfo.Type;

/** A client device paired with its own revocable token. */
export const PairedDevice = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  createdAt: Schema.Finite,
  lastSeenAt: Schema.NullOr(Schema.Finite),
});
export type PairedDevice = typeof PairedDevice.Type;

/** A device waiting for approval; the owner compares `code` with what the device shows. */
export const PairingRequest = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  /** Who asked, as seen by the gateway (tailnet user / address). */
  from: Schema.String,
  createdAt: Schema.Finite,
  expiresAt: Schema.Finite,
});
export type PairingRequest = typeof PairingRequest.Type;

// ── vault ─────────────────────────────────────────────────
/**
 * Credentials the user keeps for their bots: a website login, or a secret such as an API token
 * (named like an env var). Values never travel to clients except through `vault.reveal`, and bots
 * only ever get them as private files (`vault_use`).
 */
export const VaultKind = Schema.Literals(["login", "secret"]);
export type VaultKind = typeof VaultKind.Type;

/** An item without its secret: what `vault.list` returns. */
export const VaultItem = Schema.Struct({
  id: Schema.String,
  kind: VaultKind,
  /** A login's site name ("GitHub") or a secret's name ("GITHUB_TOKEN"). Unique, ignoring case. */
  name: Schema.String,
  /** Logins: the site's address. Empty for secrets. */
  url: Schema.String,
  /** Logins: the username or email. Empty for secrets. */
  username: Schema.String,
  /** Whether a password (login) or value (secret) is saved. */
  hasSecret: Schema.Boolean,
  /** Whether it has notes (kept with the secret: they can hold recovery codes). */
  hasNotes: Schema.Boolean,
  /** "Bots can use without asking": off means every use shows an approval card. */
  autoUse: Schema.Boolean,
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
  lastUsedAt: Schema.NullOr(Schema.Finite),
});
export type VaultItem = typeof VaultItem.Type;

/** Create or edit an item. On an edit, an empty `secret` (or `notes: null`) keeps what's saved. */
export const VaultItemInput = Schema.Struct({
  kind: VaultKind,
  name: Schema.String,
  url: Schema.String,
  username: Schema.String,
  /** The password (login) or value (secret). */
  secret: Schema.String,
  /** Null: keep the saved notes (edits). */
  notes: Schema.NullOr(Schema.String),
  autoUse: Schema.Boolean,
});
export type VaultItemInput = typeof VaultItemInput.Type;

/** Approval cards for a bot's vault_use are titled this + the item's name. */
export const VAULT_APPROVAL_TITLE = "Use vault item ";

/** An item's secret parts, for the editor's eye button. */
export const VaultSecret = Schema.Struct({ secret: Schema.String, notes: Schema.String });
export type VaultSecret = typeof VaultSecret.Type;
