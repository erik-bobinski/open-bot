import * as Schema from "effect/Schema";

import { Bot, Group, Thread } from "./domain.ts";

/**
 * Provider-agnostic thread events. Every adapter (Codex app-server, Claude Agent SDK,
 * Antigravity ACP) is normalized into this union, persisted with a per-thread `seq`,
 * and replayed to clients from any `afterSeq` cursor.
 *
 * Items with an `itemId` are upserts: a later event with the same id replaces/extends the
 * earlier one, so clients just reduce the stream into a list of items.
 */
/** A file the user attached, stored on the gateway host (`GET /attachments/:threadId/:id`). */
export const AttachmentRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  size: Schema.Finite,
  kind: Schema.Literals(["image", "file"]),
});
export type AttachmentRef = typeof AttachmentRef.Type;

/** A file in a bot's Library: one attached in any of its chats. */
export const LibraryItem = Schema.Struct({
  ...AttachmentRef.fields,
  threadId: Schema.String,
  addedAt: Schema.Finite,
});
export type LibraryItem = typeof LibraryItem.Type;

/** A message `threads.search` found. */
export const SearchHit = Schema.Struct({
  /** A bot's chat, or a group. */
  threadId: Schema.String,
  itemId: Schema.String,
  seq: Schema.Finite,
  at: Schema.Finite,
  /** The bot that wrote it. Absent: you did. */
  botId: Schema.optionalKey(Schema.String),
  /** The part with the words in it, as plain text. */
  text: Schema.String,
});
export type SearchHit = typeof SearchHit.Type;

/** What to look for, from what someone typed: every word, in any case. */
export const searchWords = (query: string): string[] =>
  query.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * A bit of an earlier bot reply quoted in a message (T3 Code's "Cite"): the reply it came from,
 * the selected text, and what the user wants to say about it (may be empty).
 */
export const Citation = Schema.Struct({
  itemId: Schema.String,
  text: Schema.String,
  comment: Schema.String,
  /** A reply to the whole message (`text` is how it starts), not to a part of it. */
  whole: Schema.optionalKey(Schema.Boolean),
});
export type Citation = typeof Citation.Type;

/** Longest selection that can be cited, in characters. */
export const MAX_CITATION_CHARS = 4000;
/** Most citations on one message. */
export const MAX_CITATIONS = 20;

export const UserMessage = Schema.TaggedStruct("UserMessage", {
  itemId: Schema.String,
  text: Schema.String,
  /** Absent on messages without attachments (and on events stored before attachments existed). */
  attachments: Schema.optionalKey(Schema.Array(AttachmentRef)),
  /** Absent on messages that don't cite anything. */
  citations: Schema.optionalKey(Schema.Array(Citation)),
  /** Sent mid-turn and steered into that turn (not queued for the next). */
  steered: Schema.optionalKey(Schema.Boolean),
  /** Sent by a cron (not typed by the user). */
  cron: Schema.optionalKey(Schema.Struct({ id: Schema.String, name: Schema.String })),
  /** Sent by another bot asking this one (its ask_bot tool), not typed by the user. */
  fromBot: Schema.optionalKey(Schema.Struct({ id: Schema.String, name: Schema.String })),
});

/**
 * A reaction to a message. Each side has one per message: another replaces it, null takes it back.
 * Only sent to apps that know it (LATER_EVENTS).
 */
export const Reacted = Schema.TaggedStruct("Reacted", {
  itemId: Schema.String,
  emoji: Schema.NullOr(Schema.String),
  /** By the bot (in a group chat, the one the envelope names). Absent: by the user. */
  bot: Schema.optionalKey(Schema.Boolean),
});

export const TurnStarted = Schema.TaggedStruct("TurnStarted", {
  turnId: Schema.String,
});

/** Streaming text. Ephemeral: never persisted, superseded by `AssistantMessage`. */
export const AssistantDelta = Schema.TaggedStruct("AssistantDelta", {
  itemId: Schema.String,
  text: Schema.String,
});

export const AssistantMessage = Schema.TaggedStruct("AssistantMessage", {
  itemId: Schema.String,
  text: Schema.String,
  /** Group chats: the bot posted it from another chat (its group_chat_post), not in a turn here. */
  posted: Schema.optionalKey(Schema.Boolean),
});

export const Reasoning = Schema.TaggedStruct("Reasoning", {
  itemId: Schema.String,
  text: Schema.String,
});

export const ToolKind = Schema.Literals(["command", "file", "mcp", "web", "agent", "other"]);
export type ToolKind = typeof ToolKind.Type;

export const ToolStatus = Schema.Literals(["running", "completed", "failed"]);
export type ToolStatus = typeof ToolStatus.Type;

export const ToolCall = Schema.TaggedStruct("ToolCall", {
  itemId: Schema.String,
  kind: ToolKind,
  title: Schema.String,
  /** Human summary of the input (command line, file list, JSON args). */
  input: Schema.String,
  status: ToolStatus,
  output: Schema.NullOr(Schema.String),
});

export const ApprovalDecision = Schema.Literals(["allow", "allow-session", "deny"]);
export type ApprovalDecision = typeof ApprovalDecision.Type;

export const ApprovalRequested = Schema.TaggedStruct("ApprovalRequested", {
  requestId: Schema.String,
  kind: ToolKind,
  title: Schema.String,
  detail: Schema.String,
  /** What "Always allow" would add to the permission rules. Absent or empty: it isn't offered. */
  rules: Schema.optionalKey(Schema.Array(Schema.String)),
});

export const ApprovalResolved = Schema.TaggedStruct("ApprovalResolved", {
  requestId: Schema.String,
  decision: ApprovalDecision,
  /** Decided by a permission rule (its pattern), not by a person. */
  rule: Schema.optionalKey(Schema.String),
});

/** One value a secret request asks for (a password, a token...). */
export const SecretField = Schema.Struct({ name: Schema.String, label: Schema.String });
export type SecretField = typeof SecretField.Type;

/**
 * A bot asks the user for a secret (T3 Code's request_secret): shown as a private card. The
 * values never travel in events; they're written to files only the bot's command reads.
 */
export const SecretRequested = Schema.TaggedStruct("SecretRequested", {
  requestId: Schema.String,
  label: Schema.String,
  reason: Schema.String,
  fields: Schema.Array(SecretField),
});

export const SecretStatus = Schema.Literals(["provided", "cancelled", "expired"]);
export type SecretStatus = typeof SecretStatus.Type;

export const SecretResolved = Schema.TaggedStruct("SecretResolved", {
  requestId: Schema.String,
  status: SecretStatus,
});

export const TurnFinished = Schema.TaggedStruct("TurnFinished", {
  turnId: Schema.String,
  status: Schema.Literals(["completed", "interrupted", "failed"]),
  error: Schema.NullOr(Schema.String),
});

export const Notice = Schema.TaggedStruct("Notice", {
  level: Schema.Literals(["info", "error"]),
  text: Schema.String,
});

// ── group chats only ─────────────────────────────────────────────────────────
const MemberRef = Schema.Struct({ id: Schema.String, name: Schema.String });
export const MemberAdded = Schema.TaggedStruct("MemberAdded", { bot: MemberRef });
export const MemberRemoved = Schema.TaggedStruct("MemberRemoved", { bot: MemberRef });
export const GroupRenamed = Schema.TaggedStruct("GroupRenamed", {
  /** Empty: back to its members' names. */
  name: Schema.String,
});

export const ThreadEvent = Schema.Union([
  UserMessage,
  TurnStarted,
  AssistantDelta,
  AssistantMessage,
  Reasoning,
  ToolCall,
  ApprovalRequested,
  ApprovalResolved,
  SecretRequested,
  SecretResolved,
  TurnFinished,
  Notice,
  MemberAdded,
  MemberRemoved,
  GroupRenamed,
  Reacted,
]);
export type ThreadEvent = typeof ThreadEvent.Type;

/**
 * Events added after apps were out there. An app that doesn't know one can't read the chat at all,
 * so it's left out unless the app says it knows it (`knows` in threads.subscribe and .history).
 */
export const LATER_EVENTS: ReadonlyArray<ThreadEvent["_tag"]> = ["Reacted"];
export const understood = (event: ThreadEvent, knows: ReadonlyArray<string> = []): boolean =>
  !LATER_EVENTS.includes(event._tag) || knows.includes(event._tag);

export const ThreadEventEnvelope = Schema.Struct({
  threadId: Schema.String,
  /** Monotonic per thread. Ephemeral events reuse the last persisted seq. */
  seq: Schema.Finite,
  at: Schema.Finite,
  ephemeral: Schema.Boolean,
  /** Group chats: the bot this is from (absent: the user, or the group itself). */
  botId: Schema.optionalKey(Schema.String),
  event: ThreadEvent,
});
export type ThreadEventEnvelope = typeof ThreadEventEnvelope.Type;

/** What `threads.subscribe` streams: a replay, a marker, then live events. */
export const ThreadStreamItem = Schema.Union([
  Schema.TaggedStruct("Event", { envelope: ThreadEventEnvelope }),
  /** Replay done; everything after this is live. */
  Schema.TaggedStruct("Synchronized", {
    lastSeq: Schema.Finite,
    /**
     * With `tail`: the first seq replayed (always a turn's start). Earlier events come from
     * `threads.history`; 1 or absent means the whole thread was replayed.
     */
    firstSeq: Schema.optionalKey(Schema.Finite),
  }),
]);
export type ThreadStreamItem = typeof ThreadStreamItem.Type;

/** Roster / sidebar feed: everything a client needs to keep its lists current. */
export const ActivityEvent = Schema.Union([
  Schema.TaggedStruct("Snapshot", {
    bots: Schema.Array(Bot),
    threads: Schema.Array(Thread),
  }),
  Schema.TaggedStruct("BotUpserted", { bot: Bot }),
  Schema.TaggedStruct("BotDeleted", { botId: Schema.String }),
  Schema.TaggedStruct("ThreadUpserted", { thread: Thread }),
  Schema.TaggedStruct("ThreadDeleted", { threadId: Schema.String }),
]);
export type ActivityEvent = typeof ActivityEvent.Type;

/**
 * The group chats' own feed. Not part of `activity.subscribe`: apps from before group chats
 * couldn't decode it, and would lose their whole roster.
 */
export const GroupsEvent = Schema.Union([
  Schema.TaggedStruct("GroupsSnapshot", { groups: Schema.Array(Group) }),
  Schema.TaggedStruct("GroupUpserted", { group: Group }),
  Schema.TaggedStruct("GroupDeleted", { groupId: Schema.String }),
]);
export type GroupsEvent = typeof GroupsEvent.Type;
