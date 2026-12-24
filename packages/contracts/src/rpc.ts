import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import {
  ComputerInfo,
  LaunchApp,
  InputAction,
  ScreenFrame,
  ScreenRequest,
  TerminalEvent,
  TerminalOpen,
} from "./computer.ts";
import {
  Bot,
  BotInput,
  PairedDevice,
  PairingRequest,
  ProviderStatus,
  ServerInfo,
  Thread,
  Track,
  Updates,
  CronWithRuns,
  Group,
  GroupInput,
  GatewaySettings,
  MemoryNote,
  AppCheck,
  AppConnection,
  AppInput,
  UsageReport,
  VaultItem,
  VaultItemInput,
  VaultSecret,
} from "./domain.ts";
import {
  ActivityEvent,
  ApprovalDecision,
  Citation,
  GroupsEvent,
  LibraryItem,
  SearchHit,
  ThreadEventEnvelope,
  ThreadStreamItem,
} from "./events.ts";

/**
 * Raised when apps from before can't work with the gateway any more, which should be never: gateway
 * and apps update at different times, so a new gateway has to keep working with the Stable apps
 * (`pnpm run verify:older` checks it). OLDEST_PROTOCOL is the oldest app the gateway still takes; it
 * turns the rest away with HTTP 426, and they say they need an update.
 */
export const PROTOCOL_VERSION = 1;
export const OLDEST_PROTOCOL = 1;

export class GatewayError extends Schema.TaggedError<GatewayError>()("GatewayError", {
  message: Schema.String,
}) {}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("NotFoundError", {
  entity: Schema.String,
  id: Schema.String,
}) {}

const Errors = Schema.Union([GatewayError, NotFoundError]);

// ── server ────────────────────────────────────────────────────────────────────
export const ServerGetInfo = Rpc.make("server.getInfo", { success: ServerInfo });
export const ProvidersList = Rpc.make("providers.list", {
  payload: { refresh: Schema.Boolean },
  success: Schema.Array(ProviderStatus),
});

// ── updates (docs/development.md) ─────────────────────────────────────────────
/** Which releases the gateway follows, and the apps with it. Only when ServerInfo has a `track`. */
export const UpdatesGet = Rpc.make("updates.get", { success: Updates, error: Errors });
export const UpdatesSetTrack = Rpc.make("updates.setTrack", {
  payload: { track: Track },
  success: Updates,
  error: Errors,
});

// ── roster ────────────────────────────────────────────────────────────────────
export const ActivitySubscribe = Rpc.make("activity.subscribe", {
  success: ActivityEvent,
  stream: true,
});
export const BotsCreate = Rpc.make("bots.create", {
  payload: { input: BotInput },
  success: Bot,
  error: Errors,
});
export const BotsUpdate = Rpc.make("bots.update", {
  payload: { botId: Schema.String, input: BotInput },
  success: Bot,
  error: Errors,
});
export const BotsDelete = Rpc.make("bots.delete", {
  payload: { botId: Schema.String },
  error: Errors,
});

// ── group chats ───────────────────────────────────────────────────────────────
/** A group's id is a thread id everywhere else: `threads.send`, `.subscribe`, `.interrupt`… */
export const GroupsSubscribe = Rpc.make("groups.subscribe", {
  success: GroupsEvent,
  stream: true,
});
export const GroupsCreate = Rpc.make("groups.create", {
  payload: { input: GroupInput },
  success: Group,
  error: Errors,
});
/** Its name, purpose, avatar and members; bots added or left out join or leave. */
export const GroupsUpdate = Rpc.make("groups.update", {
  payload: { groupId: Schema.String, input: GroupInput },
  success: Group,
  error: Errors,
});
export const GroupsDelete = Rpc.make("groups.delete", {
  payload: { groupId: Schema.String },
  error: Errors,
});

// ── threads ───────────────────────────────────────────────────────────────────
export const ThreadsCreate = Rpc.make("threads.create", {
  payload: { botId: Schema.String, title: Schema.NullOr(Schema.String) },
  success: Thread,
  error: Errors,
});
export const ThreadsDelete = Rpc.make("threads.delete", {
  payload: { threadId: Schema.String },
  error: Errors,
});
export const ThreadsSubscribe = Rpc.make("threads.subscribe", {
  payload: {
    threadId: Schema.String,
    afterSeq: Schema.Finite,
    /**
     * From the start (`afterSeq` 0): replay only about this many recent events, from the start of
     * a turn, so a long chat opens quickly. Omitted: replay everything.
     */
    tail: Schema.optionalKey(Schema.Finite),
    /** Which of LATER_EVENTS the app can read; the others are left out. */
    knows: Schema.optionalKey(Schema.Array(Schema.String)),
  },
  success: ThreadStreamItem,
  error: Errors,
  stream: true,
});
/**
 * Older history for a chat opened with `tail`: about `limit` events before `beforeSeq`, from the
 * start of a turn. `firstSeq` is the page's first seq; more remain while it's above 1.
 */
export const ThreadsHistory = Rpc.make("threads.history", {
  payload: {
    threadId: Schema.String,
    beforeSeq: Schema.Finite,
    limit: Schema.Finite,
    knows: Schema.optionalKey(Schema.Array(Schema.String)),
  },
  success: Schema.Struct({ events: Schema.Array(ThreadEventEnvelope), firstSeq: Schema.Finite }),
  error: Errors,
});
/**
 * Messages with all of these words in them, in any chat, newest first. Only when ServerInfo has
 * `search`.
 */
export const ThreadsSearch = Rpc.make("threads.search", {
  payload: { query: Schema.String },
  success: Schema.Array(SearchHit),
});
/** An upload riding along with `threads.send`: base64 bytes, ≤ 25 MB each, ≤ 10 per message. */
export const AttachmentUpload = Schema.Struct({
  name: Schema.String,
  mimeType: Schema.String,
  data: Schema.String,
});
export type AttachmentUpload = typeof AttachmentUpload.Type;

export const ThreadsSend = Rpc.make("threads.send", {
  payload: {
    threadId: Schema.String,
    /**
     * The app's own id for the message, which becomes its `itemId`. Sent again with the same one
     * (the connection dropped, so the app can't know), it arrives once.
     */
    id: Schema.optionalKey(Schema.String),
    text: Schema.String,
    attachments: Schema.optionalKey(Schema.Array(AttachmentUpload)),
    citations: Schema.optionalKey(Schema.Array(Citation)),
  },
  error: Errors,
});
/** React to a bot's message with one of REACTIONS, or take the reaction back (null). */
export const ThreadsReact = Rpc.make("threads.react", {
  payload: { threadId: Schema.String, itemId: Schema.String, emoji: Schema.NullOr(Schema.String) },
  error: Errors,
});
export const ThreadsInterrupt = Rpc.make("threads.interrupt", {
  payload: { threadId: Schema.String },
  error: Errors,
});
/** Answer a secret request: the values by field name, or null to decline. */
export const ThreadsProvideSecret = Rpc.make("threads.provideSecret", {
  payload: {
    threadId: Schema.String,
    requestId: Schema.String,
    values: Schema.NullOr(Schema.Record(Schema.String, Schema.String)),
  },
  error: Errors,
});
export const ThreadsRespondApproval = Rpc.make("threads.respondApproval", {
  payload: { threadId: Schema.String, requestId: Schema.String, decision: ApprovalDecision },
  error: Errors,
});

// ── knowledge (a bot's memory) and library (its files) ───────────────────────
/** The bot's own notes and the shared facts about the user, newest first. */
export const MemoryList = Rpc.make("memory.list", {
  payload: { botId: Schema.String },
  success: Schema.Array(MemoryNote),
  error: Errors,
});
/** Add a note by hand: `shared` makes it a fact every bot sees (Profile). */
export const MemorySave = Rpc.make("memory.save", {
  payload: { botId: Schema.String, body: Schema.String, shared: Schema.Boolean },
  success: MemoryNote,
  error: Errors,
});
export const MemoryUpdate = Rpc.make("memory.update", {
  payload: { botId: Schema.String, id: Schema.String, body: Schema.String },
  success: MemoryNote,
  error: Errors,
});
export const MemoryForget = Rpc.make("memory.forget", {
  payload: { botId: Schema.String, id: Schema.String },
  error: Errors,
});
/** Every file attached in the bot's chats (or in a group: `botId` is its id), newest first. */
export const LibraryList = Rpc.make("library.list", {
  payload: { botId: Schema.String },
  success: Schema.Array(LibraryItem),
  error: Errors,
});

/** Settings → Usage. */
export const UsageGet = Rpc.make("usage.get", { success: UsageReport });

// ── connected apps (MCP servers for every bot) ───────────────────────────────
export const AppsList = Rpc.make("apps.list", { success: Schema.Array(AppConnection) });
/** Create (`id` null) or replace an app. Running chats pick it up at their next message. */
export const AppsSave = Rpc.make("apps.save", {
  payload: { id: Schema.NullOr(Schema.String), input: AppInput },
  success: AppConnection,
  error: Errors,
});
export const AppsDelete = Rpc.make("apps.delete", {
  payload: { id: Schema.String },
  error: Errors,
});
/** Start the app's MCP server once and list its tools. */
export const AppsCheck = Rpc.make("apps.check", {
  payload: { id: Schema.String },
  success: AppCheck,
  error: Errors,
});

// ── vault (logins and secrets bots can use without seeing) ──────────────────
/** Every item, without its values. */
export const VaultList = Rpc.make("vault.list", {
  success: Schema.Array(VaultItem),
  error: Errors,
});
/** Create (`id` null) or edit an item. An empty secret on an edit keeps the saved one. */
export const VaultSave = Rpc.make("vault.save", {
  payload: { id: Schema.NullOr(Schema.String), input: VaultItemInput },
  success: VaultItem,
  error: Errors,
});
export const VaultDelete = Rpc.make("vault.delete", {
  payload: { id: Schema.String },
  error: Errors,
});
/** The saved password or value (and notes), for the editor's eye button. */
export const VaultReveal = Rpc.make("vault.reveal", {
  payload: { id: Schema.String },
  success: VaultSecret,
  error: Errors,
});

// ── computer (remote control of the gateway host) ─────────────────────────────
export const ComputerGetInfo = Rpc.make("computer.getInfo", { success: ComputerInfo });
export const ComputerScreen = Rpc.make("computer.screen", {
  payload: ScreenRequest,
  success: ScreenFrame,
  error: Errors,
  stream: true,
});
export const ComputerInput = Rpc.make("computer.input", {
  payload: {
    action: InputAction,
    /** A bot's own desktop (its id); absent = the host's live desktop. */
    desktop: Schema.optionalKey(Schema.String),
  },
  error: Errors,
});
/**
 * A bot's own desktop (docs/bot-desktops.md): replace it with a copy of another bot's (its
 * logins and settings), or with an empty one. Either stops the bot's desktop first.
 */
export const DesktopsCopy = Rpc.make("desktops.copy", {
  payload: { botId: Schema.String, fromBotId: Schema.String },
  error: Errors,
});
export const DesktopsReset = Rpc.make("desktops.reset", {
  payload: { botId: Schema.String },
  error: Errors,
});
/**
 * Take control: while `active`, bots can't act on that desktop (a bot's own, or the host's when
 * `desktop` is absent). Apps renew it every 20 s while in control; it lapses after a minute.
 */
export const ComputerControl = Rpc.make("computer.control", {
  payload: { active: Schema.Boolean, desktop: Schema.optionalKey(Schema.String) },
  error: Errors,
});
/** A bot's crons with their recent runs (bots create them; people pause, test or delete). */
export const CronsList = Rpc.make("crons.list", {
  payload: { botId: Schema.String },
  success: Schema.Array(CronWithRuns),
  error: Errors,
});
export const CronsSetActive = Rpc.make("crons.setActive", {
  payload: { cronId: Schema.String, active: Schema.Boolean },
  error: Errors,
});
/** Run it now (real work, like a scheduled run). */
export const CronsTest = Rpc.make("crons.test", {
  payload: { cronId: Schema.String },
  error: Errors,
});
export const CronsDelete = Rpc.make("crons.delete", {
  payload: { cronId: Schema.String },
  error: Errors,
});
export const SettingsGet = Rpc.make("settings.get", { success: GatewaySettings });
export const SettingsUpdate = Rpc.make("settings.update", {
  payload: { settings: GatewaySettings },
  success: GatewaySettings,
  error: Errors,
});
/** The computer view's Open menu: start a browser, file manager or terminal there. */
export const ComputerOpenApp = Rpc.make("computer.openApp", {
  payload: { app: LaunchApp, desktop: Schema.optionalKey(Schema.String) },
  error: Errors,
});
/** A bot's own desktop, started if it isn't running (docs/bot-desktops.md). */
export const ComputerDesktopInfo = Rpc.make("computer.desktopInfo", {
  payload: { botId: Schema.String },
  success: ComputerInfo,
  error: Errors,
});

/** The PTY lives exactly as long as this stream subscription. */
export const TerminalStart = Rpc.make("terminal.start", {
  payload: TerminalOpen,
  success: TerminalEvent,
  error: Errors,
  stream: true,
});
export const TerminalWrite = Rpc.make("terminal.write", {
  payload: { terminalId: Schema.String, data: Schema.String },
  error: Errors,
});
export const TerminalResize = Rpc.make("terminal.resize", {
  payload: { terminalId: Schema.String, cols: Schema.Finite, rows: Schema.Finite },
  error: Errors,
});

// ── devices (pairing approvals from any already-paired client) ───────────────
export const DevicesList = Rpc.make("devices.list", { success: Schema.Array(PairedDevice) });
export const DevicesRevoke = Rpc.make("devices.revoke", {
  payload: { deviceId: Schema.String },
  error: Errors,
});
export const PairingPending = Rpc.make("pairing.pending", {
  success: Schema.Array(PairingRequest),
});
export const PairingApprove = Rpc.make("pairing.approve", {
  payload: { code: Schema.String },
  success: PairedDevice,
  error: Errors,
});
export const PairingDeny = Rpc.make("pairing.deny", {
  payload: { code: Schema.String },
  error: Errors,
});

export const GatewayRpcs = RpcGroup.make(
  ServerGetInfo,
  UpdatesGet,
  UpdatesSetTrack,
  ProvidersList,
  ActivitySubscribe,
  BotsCreate,
  BotsUpdate,
  BotsDelete,
  GroupsSubscribe,
  GroupsCreate,
  GroupsUpdate,
  GroupsDelete,
  ThreadsCreate,
  ThreadsDelete,
  ThreadsSubscribe,
  ThreadsHistory,
  ThreadsSearch,
  ThreadsSend,
  ThreadsReact,
  ThreadsInterrupt,
  ThreadsRespondApproval,
  ThreadsProvideSecret,
  ComputerGetInfo,
  ComputerScreen,
  ComputerInput,
  ComputerDesktopInfo,
  ComputerOpenApp,
  ComputerControl,
  SettingsGet,
  SettingsUpdate,
  CronsList,
  CronsSetActive,
  CronsTest,
  CronsDelete,
  MemoryList,
  MemorySave,
  MemoryUpdate,
  MemoryForget,
  LibraryList,
  UsageGet,
  AppsList,
  AppsSave,
  AppsDelete,
  AppsCheck,
  VaultList,
  VaultSave,
  VaultDelete,
  VaultReveal,
  DesktopsCopy,
  DesktopsReset,
  TerminalStart,
  TerminalWrite,
  TerminalResize,
  DevicesList,
  DevicesRevoke,
  PairingPending,
  PairingApprove,
  PairingDeny,
);
