import type { DatabaseSync } from "node:sqlite";

import { CRON_SILENT, plainLine, type SearchHit, searchWords } from "@open-bot/contracts";

/**
 * Looking through every message (the apps' search). It reads them all, newest first, until it has
 * enough: a year of chats takes a few milliseconds, so there's no index to keep.
 */
const MOST = 50;

const MESSAGES = `json_extract(event, '$._tag') IN ('UserMessage', 'AssistantMessage')
  AND json_extract(event, '$.cron') IS NULL`;
const FIELDS = `seq, at, json_extract(event, '$.itemId') AS item, json_extract(event, '$.text') AS text,
  json_extract(event, '$._tag') = 'UserMessage' AS asked`;
// Rows are numbered as they're written, so that's their order in time, across chats.
const IN_CHATS = `SELECT ${FIELDS}, thread_id AS chat, json_extract(event, '$.fromBot.id') AS asker,
    (SELECT bot_id FROM threads WHERE id = thread_id) AS bot
  FROM thread_events WHERE ${MESSAGES}
  AND thread_id NOT IN (SELECT id FROM threads WHERE group_id IS NOT NULL)
  ORDER BY rowid DESC`;
const IN_GROUPS = `SELECT ${FIELDS}, group_id AS chat, NULL AS asker, bot_id AS bot
  FROM group_events WHERE ${MESSAGES} ORDER BY rowid DESC`;
const AFTER = `SELECT json_extract(event, '$._tag') AS tag, json_extract(event, '$.title') AS title
  FROM thread_events WHERE thread_id = ? AND seq > ? ORDER BY seq`;

export function searchMessages(db: DatabaseSync, query: string): SearchHit[] {
  const words = searchWords(query);
  if (!words.length) return [];
  const after = db.prepare(AFTER);
  /**
   * Whether it's a reply, not a note a bot wrote on the way to one: apps fold those away with its
   * other steps (transcript.ts), so there would be nothing to show.
   */
  const isReply = (chat: string, seq: number): boolean => {
    for (const { tag, title } of after.iterate(chat, seq)) {
      if (tag === "TurnFinished" || tag === "UserMessage") return true;
      if (tag === "Reasoning") return false;
      if (tag === "ToolCall" && !/open[-_]memory.*(?:show_card|[^a-z]react$)/i.test(String(title)))
        return false;
    }
    return false; // still at it
  };
  const find = (sql: string, inGroup: boolean): SearchHit[] => {
    const hits: SearchHit[] = [];
    for (const row of db.prepare(sql).iterate()) {
      const text = String(row.text ?? "");
      const lower = text.toLowerCase();
      if (!words.every((word) => lower.includes(word))) continue;
      const chat = String(row.chat);
      if (
        !row.asked &&
        (text.trim() === CRON_SILENT || (!inGroup && !isReply(chat, Number(row.seq))))
      )
        continue;
      const by = row.asked ? row.asker : row.bot;
      hits.push({
        threadId: chat,
        itemId: String(row.item),
        seq: Number(row.seq),
        at: Number(row.at),
        ...(by == null ? {} : { botId: String(by) }),
        text: around(text, words),
      });
      if (hits.length === MOST) break;
    }
    return hits;
  };
  return [...find(IN_CHATS, false), ...find(IN_GROUPS, true)]
    .sort((a, b) => b.at - a.at)
    .slice(0, MOST);
}

const BEFORE = 32;
const LENGTH = 200;

const firstOf = (text: string, words: ReadonlyArray<string>): number => {
  const lower = text.toLowerCase();
  const found = words.map((word) => lower.indexOf(word)).filter((at) => at >= 0);
  return found.length ? Math.min(...found) : -1;
};

/** The part of a message around the first of the words, on one line, without Markdown. */
export function around(message: string, words: ReadonlyArray<string>): string {
  // Tidying Markdown takes a while on a long message, and only a line of it is shown.
  const near = Math.max(0, firstOf(message, words) - 4 * BEFORE);
  const markdown = message.slice(near, near + 3 * LENGTH);
  const plain = markdown
    .split("\n")
    .filter((line) => !/^\s*(?:```|~~~)|^[\s:|-]+$/.test(line)) // fences, a table's rule
    .map((line) =>
      line.trim().startsWith("|")
        ? line.split("|").map(plainLine).filter(Boolean).join(" · ")
        : plainLine(line),
    )
    .filter(Boolean)
    .join(" ");
  // Only in a link's address, say: as it was written, then.
  const text = firstOf(plain, words) >= 0 ? plain : markdown.replace(/\s+/g, " ").trim();
  const at = firstOf(text, words);
  let from = Math.max(0, at - BEFORE);
  const space = from > 0 || near > 0 ? text.indexOf(" ", from) : -1;
  if (space >= 0 && space < at) from = space + 1; // from the start of a word
  const end = from + LENGTH;
  const more = end < text.length || near + 3 * LENGTH < message.length;
  return `${from + near > 0 ? "…" : ""}${text.slice(from, end).trimEnd()}${more ? "…" : ""}`;
}
