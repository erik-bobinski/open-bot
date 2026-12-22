/**
 * @mentions in group chats, read the same way by the gateway (who takes a turn) and the apps
 * (highlighting, "add them first?"). A mention is `@` and a bot's name, spaces and all, in any
 * case; `@everyone` (or `@all`) is every member.
 */
export interface Mentionable {
  readonly id: string;
  readonly name: string;
}

export type MentionPart =
  | { readonly type: "text"; readonly text: string }
  /** `id` null: everyone. */
  | { readonly type: "mention"; readonly text: string; readonly id: string | null };

const EVERYONE = ["everyone", "all"];
const wordy = (ch: string | undefined): boolean => ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);

/** Splits text into plain runs and mentions. */
export function mentionParts(text: string, bots: ReadonlyArray<Mentionable>): MentionPart[] {
  // Longest first, so "@Research Bot" isn't read as "@Research".
  const names = [
    ...bots.map((b) => ({ id: b.id as string | null, name: b.name.trim().toLowerCase() })),
    ...EVERYONE.map((name) => ({ id: null, name })),
  ]
    .filter((n) => n.name.length > 0)
    .sort((a, b) => b.name.length - a.name.length);
  const lower = text.toLowerCase();
  const parts: MentionPart[] = [];
  let from = 0;
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    // An email address or a handle inside a word isn't a mention.
    if (at < from || wordy(text[at - 1])) continue;
    const hit = names.find(
      (n) => lower.startsWith(n.name, at + 1) && !wordy(text[at + 1 + n.name.length]),
    );
    if (!hit) continue;
    const end = at + 1 + hit.name.length;
    if (at > from) parts.push({ type: "text", text: text.slice(from, at) });
    parts.push({ type: "mention", text: text.slice(at, end), id: hit.id });
    from = end;
  }
  if (from < text.length) parts.push({ type: "text", text: text.slice(from) });
  return parts;
}

/** Who a message mentions, in order and without repeats. */
export function mentionsIn(
  text: string,
  bots: ReadonlyArray<Mentionable>,
): { readonly ids: ReadonlyArray<string>; readonly everyone: boolean } {
  const ids = new Set<string>();
  let everyone = false;
  for (const part of mentionParts(text, bots)) {
    if (part.type !== "mention") continue;
    if (part.id === null) everyone = true;
    else ids.add(part.id);
  }
  return { ids: [...ids], everyone };
}
