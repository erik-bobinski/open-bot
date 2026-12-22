import * as NodeCrypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import {
  Avatar,
  type Group,
  type GroupInput,
  ThreadEvent as ThreadEventSchema,
  type ThreadEvent,
  type ThreadEventEnvelope,
} from "@open-bot/contracts";
import * as Schema from "effect/Schema";

import { type ChatMessage, containing, MESSAGE_COLUMNS, rowToMessage } from "../chatMessages.ts";

/**
 * Group chats on disk. A group has its own event log (what the chat shows). Each member also has a
 * seat: an ordinary thread of that bot, hidden from the roster, where its turns for the group run
 * with their own provider session. `seen_seq` is how far into the group's log that seat has read.
 */
export type StoredGroup = Omit<Group, "turns">;
export interface Seat {
  readonly groupId: string;
  readonly botId: string;
  readonly threadId: string;
  readonly seenSeq: number;
}

export const GROUP_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS group_chats (
     id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
     avatar TEXT, last_message_preview TEXT NOT NULL DEFAULT '', last_speaker_id TEXT,
     last_seq INTEGER NOT NULL DEFAULT 0, last_visible_seq INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS group_members (
     group_id TEXT NOT NULL REFERENCES group_chats(id) ON DELETE CASCADE,
     bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
     thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
     seen_seq INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL,
     PRIMARY KEY (group_id, bot_id))`,
  `CREATE TABLE IF NOT EXISTS group_events (
     group_id TEXT NOT NULL REFERENCES group_chats(id) ON DELETE CASCADE,
     seq INTEGER NOT NULL, at INTEGER NOT NULL, bot_id TEXT, event TEXT NOT NULL,
     PRIMARY KEY (group_id, seq))`,
];

type Row = Record<string, unknown>;
type Param = string | number | null;

const AvatarJson = Schema.fromJsonString(Avatar);
const decodeEvent = Schema.decodeUnknownSync(Schema.fromJsonString(ThreadEventSchema));
const encodeEvent = Schema.encodeSync(Schema.fromJsonString(ThreadEventSchema));

const readAvatar = (raw: unknown): Avatar | null => {
  if (typeof raw !== "string") return null;
  try {
    return Schema.decodeUnknownSync(AvatarJson)(raw);
  } catch {
    return null;
  }
};

export const makeGroupDb = (db: DatabaseSync) => {
  const all = (sql: string, ...params: Param[]) => db.prepare(sql).all(...params) as Row[];
  const one = (sql: string, ...params: Param[]) =>
    db.prepare(sql).get(...params) as Row | undefined;
  const run = (sql: string, ...params: Param[]) => db.prepare(sql).run(...params);

  const membersOf = (groupId: string) =>
    all(
      "SELECT bot_id FROM group_members WHERE group_id = ? ORDER BY added_at, rowid",
      groupId,
    ).map((r) => String(r.bot_id));

  const toGroup = (r: Row): StoredGroup => ({
    id: String(r.id),
    name: String(r.name),
    description: String(r.description),
    avatar: readAvatar(r.avatar),
    memberIds: membersOf(String(r.id)),
    lastMessagePreview: String(r.last_message_preview),
    lastSpeakerId: r.last_speaker_id == null ? null : String(r.last_speaker_id),
    lastSeq: Number(r.last_seq),
    lastVisibleSeq: Number(r.last_visible_seq),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  });
  const toSeat = (r: Row): Seat => ({
    groupId: String(r.group_id),
    botId: String(r.bot_id),
    threadId: String(r.thread_id),
    seenSeq: Number(r.seen_seq),
  });
  const toEnvelope =
    (groupId: string) =>
    (r: Row): ThreadEventEnvelope => ({
      threadId: groupId,
      seq: Number(r.seq),
      at: Number(r.at),
      ephemeral: false,
      ...(r.bot_id == null ? {} : { botId: String(r.bot_id) }),
      event: decodeEvent(String(r.event)),
    });

  const get = (id: string): StoredGroup | undefined => {
    const r = one("SELECT * FROM group_chats WHERE id = ?", id);
    return r ? toGroup(r) : undefined;
  };

  return {
    get,
    list: () => all("SELECT * FROM group_chats ORDER BY updated_at DESC").map(toGroup),
    create: (input: Pick<GroupInput, "name" | "description" | "avatar">): StoredGroup => {
      const id = NodeCrypto.randomUUID();
      const t = Date.now();
      run(
        "INSERT INTO group_chats (id, name, description, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        id,
        input.name,
        input.description,
        input.avatar ? JSON.stringify(input.avatar) : null,
        t,
        t,
      );
      return get(id)!;
    },
    update: (id: string, input: Pick<GroupInput, "name" | "description" | "avatar">) => {
      run(
        "UPDATE group_chats SET name = ?, description = ?, avatar = ? WHERE id = ?",
        input.name,
        input.description,
        input.avatar ? JSON.stringify(input.avatar) : null,
        id,
      );
      return get(id);
    },
    /** Its members' seats go with it (their threads aren't tied to it by a foreign key). */
    remove: (id: string) => {
      run("DELETE FROM threads WHERE group_id = ?", id);
      run("DELETE FROM group_chats WHERE id = ?", id);
    },

    seats: (): Seat[] => all("SELECT * FROM group_members ORDER BY added_at, rowid").map(toSeat),
    seat: (groupId: string, botId: string): Seat | undefined => {
      const r = one(
        "SELECT * FROM group_members WHERE group_id = ? AND bot_id = ?",
        groupId,
        botId,
      );
      return r ? toSeat(r) : undefined;
    },
    addSeat: (groupId: string, botId: string, seenSeq: number): Seat => {
      const threadId = NodeCrypto.randomUUID();
      const t = Date.now();
      run(
        `INSERT INTO threads (id, bot_id, group_id, title, status, created_at, updated_at)
         VALUES (?, ?, ?, 'Group chat', 'idle', ?, ?)`,
        threadId,
        botId,
        groupId,
        t,
        t,
      );
      run(
        "INSERT INTO group_members (group_id, bot_id, thread_id, seen_seq, added_at) VALUES (?, ?, ?, ?, ?)",
        groupId,
        botId,
        threadId,
        seenSeq,
        t,
      );
      return { groupId, botId, threadId, seenSeq };
    },
    removeSeat: (seat: Seat) => {
      run("DELETE FROM group_members WHERE group_id = ? AND bot_id = ?", seat.groupId, seat.botId);
      run("DELETE FROM threads WHERE id = ?", seat.threadId);
    },
    setSeen: (seat: Pick<Seat, "groupId" | "botId">, seq: number) =>
      void run(
        "UPDATE group_members SET seen_seq = MAX(seen_seq, ?) WHERE group_id = ? AND bot_id = ?",
        seq,
        seat.groupId,
        seat.botId,
      ),

    /**
     * Adds to the group's log. `quiet` events don't count as unread; `preview` makes it the last
     * message the roster shows.
     */
    append: (
      groupId: string,
      botId: string | null,
      event: ThreadEvent,
      { quiet = false, preview }: { quiet?: boolean; preview?: string | undefined } = {},
    ): ThreadEventEnvelope => {
      const at = Date.now();
      const seq =
        Number(one("SELECT last_seq FROM group_chats WHERE id = ?", groupId)?.last_seq ?? 0) + 1;
      run(
        "INSERT INTO group_events (group_id, seq, at, bot_id, event) VALUES (?, ?, ?, ?, ?)",
        groupId,
        seq,
        at,
        botId,
        encodeEvent(event),
      );
      run(
        "UPDATE group_chats SET last_seq = ?, last_visible_seq = CASE WHEN ? THEN last_visible_seq ELSE ? END, updated_at = ? WHERE id = ?",
        seq,
        quiet ? 1 : 0,
        seq,
        at,
        groupId,
      );
      if (preview !== undefined)
        run(
          "UPDATE group_chats SET last_message_preview = ?, last_speaker_id = ? WHERE id = ?",
          preview,
          botId,
          groupId,
        );
      return {
        threadId: groupId,
        seq,
        at,
        ephemeral: false,
        ...(botId === null ? {} : { botId }),
        event,
      };
    },
    eventsAfter: (groupId: string, afterSeq: number) =>
      all(
        "SELECT * FROM group_events WHERE group_id = ? AND seq > ? ORDER BY seq",
        groupId,
        afterSeq,
      ).map(toEnvelope(groupId)),
    eventsBetween: (groupId: string, fromSeq: number, beforeSeq: number) =>
      all(
        "SELECT * FROM group_events WHERE group_id = ? AND seq >= ? AND seq < ? ORDER BY seq",
        groupId,
        fromSeq,
        beforeSeq,
      ).map(toEnvelope(groupId)),
    /** Where a page of about `limit` events before `beforeSeq` starts: at a message of the user's. */
    pageStart: (groupId: string, beforeSeq: number, limit: number): number => {
      const cutoff = beforeSeq - Math.max(1, Math.floor(limit));
      if (cutoff <= 1) return 1;
      const asked = one(
        `SELECT MAX(seq) AS seq FROM group_events
          WHERE group_id = ? AND seq <= ? AND json_extract(event, '$._tag') = 'UserMessage'`,
        groupId,
        cutoff,
      )?.seq;
      return Math.max(1, Number(asked ?? 1));
    },
    /** Which bot sent a message (for quotes); null when it was the user, or it's gone. */
    authorOf: (groupId: string, itemId: string): string | null => {
      const r = one(
        `SELECT bot_id FROM group_events
          WHERE group_id = ? AND json_extract(event, '$.itemId') = ?
            AND json_extract(event, '$._tag') IN ('UserMessage', 'AssistantMessage')
          ORDER BY seq LIMIT 1`,
        groupId,
        itemId,
      );
      return r?.bot_id == null ? null : String(r.bot_id);
    },
    /** A message by its id; null when there's none. */
    messageOf: (groupId: string, itemId: string): ChatMessage | null =>
      rowToMessage(
        one(
          `SELECT ${MESSAGE_COLUMNS} FROM group_events
            WHERE group_id = ? AND json_extract(event, '$.itemId') = ?
              AND json_extract(event, '$._tag') IN ('UserMessage', 'AssistantMessage')
            ORDER BY seq DESC LIMIT 1`,
          groupId,
          itemId,
        ),
      ),
    /** The latest message with `words` in it that `botId` didn't write; the user's, without words. */
    latestFor: (groupId: string, botId: string, words: string): ChatMessage | null =>
      rowToMessage(
        one(
          `SELECT ${MESSAGE_COLUMNS} FROM group_events
            WHERE group_id = ? AND json_extract(event, '$.text') LIKE ? ESCAPE '\\'
              AND (json_extract(event, '$._tag') = 'UserMessage'
                OR (? != '' AND json_extract(event, '$._tag') = 'AssistantMessage' AND bot_id != ?))
            ORDER BY seq DESC LIMIT 1`,
          groupId,
          containing(words),
          words,
          botId,
        ),
      ),
  };
};
export type GroupDb = ReturnType<typeof makeGroupDb>;
