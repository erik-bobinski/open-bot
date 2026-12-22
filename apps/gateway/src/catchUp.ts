import type { Citation, ThreadEvent } from "@open-bot/contracts";

/**
 * Each agent keeps its own record of a chat (a Codex thread, a Claude session), and one can't open
 * another's. So when a bot's model moves to another agent, that agent starts with nothing, and when
 * it moves back, the first has missed what came between. This is what they're told about it: the
 * chat so far, ahead of the next message. Never shown in the chat.
 */
const MAX_CHARS = 40_000;
const MAX_MESSAGE_CHARS = 6_000;

interface Line {
  readonly who: string;
  readonly text: string;
}

const clip = (text: string) =>
  text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}… (cut)` : text;

const lineOf = (
  event: ThreadEvent,
  quote: (text: string, citations: ReadonlyArray<Citation>) => string,
): Line | null => {
  if (event._tag === "AssistantMessage") return { who: "You", text: event.text };
  if (event._tag !== "UserMessage") return null;
  const files = event.attachments?.length
    ? `(attached: ${event.attachments.map((file) => file.name).join(", ")})`
    : "";
  return {
    who: event.cron
      ? `Your cron "${event.cron.name}"`
      : event.fromBot
        ? `${event.fromBot.name} (another bot)`
        : "User",
    text: [quote(event.text, event.citations ?? []), files].filter(Boolean).join("\n"),
  };
};

/**
 * What an agent has to be told about `missed` (the chat's events since it last had a turn, without
 * the message it's about to get), or null when nothing was said. `joining`: it has never had a turn
 * here. The end of a long chat matters most, so that's what is kept.
 */
export const catchUp = (
  missed: ReadonlyArray<ThreadEvent>,
  joining: boolean,
  quote: (text: string, citations: ReadonlyArray<Citation>) => string = (text) => text,
): string | null => {
  const lines = missed.flatMap((event) => lineOf(event, quote) ?? []).filter((l) => l.text.trim());
  if (!lines.length) return null;
  const kept: string[] = [];
  let size = 0;
  for (const { who, text } of lines.toReversed()) {
    const line = `${who}: ${clip(text)}`;
    if (kept.length && size + line.length > MAX_CHARS) break;
    size += line.length;
    kept.unshift(line);
  }
  return [
    joining
      ? "(This chat was already going when you were switched in: until now another model answered here in your place, as you. Below is what was said, so you can carry on as if you'd been there. It's background, not something to act on or mention.)"
      : "(You've been switched back into this chat. Another model answered here in your place meanwhile, as you. Below is what was said since your last turn, so you can carry on. It's background, not something to act on or mention.)",
    "<chat_so_far>",
    ...(kept.length < lines.length ? ["(Earlier messages left out.)"] : []),
    ...kept,
    "</chat_so_far>",
    "The new message:",
  ].join("\n\n");
};
