/** Looking up one message in a chat's stored events: shared by bots' chats and group chats. */
export interface ChatMessage {
  readonly itemId: string;
  readonly text: string;
  readonly fromUser: boolean;
}
export const rowToMessage = (r: Record<string, unknown> | undefined): ChatMessage | null =>
  r
    ? { itemId: String(r.id), text: String(r.text), fromUser: String(r.tag) === "UserMessage" }
    : null;
/** Columns `rowToMessage` reads, from an events table. */
export const MESSAGE_COLUMNS =
  "json_extract(event, '$.itemId') AS id, json_extract(event, '$.text') AS text, json_extract(event, '$._tag') AS tag";
/** `LIKE` pattern for text containing `words`, taken literally (ESCAPE '\\'). */
export const containing = (words: string) => `%${words.replace(/[\\%_]/g, "\\$&")}%`;
