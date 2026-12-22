/**
 * Connected bots: a bot asks another bot with the open-memory server's
 * `ask_bot`. The question goes into the other bot's chat as a message from the asking bot, and
 * the answer (that turn's final reply) comes back as the tool's result.
 *
 * Asks can chain (A asks B, B asks C) but never loop: every turn belongs to an ask chain, and these
 * rules decide whether a bot may ask another from the turn it's in.
 */

/** How long ask_bot waits for the other bot's turn to finish. */
export const ASK_TIMEOUT_MS = 10 * 60_000;
/** A asks B (1), B asks C (2); C may not pass it on. */
export const MAX_ASK_DEPTH = 2;
/** Longest question one bot can send another, in characters. */
export const MAX_ASK_CHARS = 8000;

export interface BotRef {
  readonly id: string;
  readonly name: string;
}

/** The ask chain a turn belongs to. */
export interface AskChain {
  /**
   * One id per chain: a turn the user (or a cron) started begins a new one, and every ask from it
   * carries it down. A turn that took several queued messages at once can belong to several.
   */
  readonly roots: ReadonlyArray<string>;
  /** The bots that asked, top first: empty for a turn the user (or a cron) started. */
  readonly askers: ReadonlyArray<BotRef>;
}

/** The chain a turn carrying these messages belongs to: a new one unless it carries asks. */
export const chainOf = (
  chains: ReadonlyArray<AskChain | undefined>,
  newRoot: () => string,
): AskChain => {
  const asked = chains.filter((c): c is AskChain => c !== undefined);
  if (asked.length === 0) return { roots: [newRoot()], askers: [] };
  return {
    roots: [...new Set(asked.flatMap((c) => c.roots))],
    // The deepest one decides how much further it may go.
    askers: asked.reduce((a, b) => (b.askers.length > a.askers.length ? b : a)).askers,
  };
};

/** The chain an ask from a turn in `chain`, by `asker`, starts in the other bot's chat. */
export const askedChain = (chain: AskChain, asker: BotRef): AskChain => ({
  roots: chain.roots,
  askers: [...chain.askers, asker],
});

/**
 * Why `asker` (in a turn of `chain`) may not ask `target` (whose chat is in a turn of
 * `targetChain`, or idle), or null when it may. The text goes back to the asking bot.
 */
export const askRefusal = ({
  asker,
  target,
  chain,
  targetChain,
}: {
  readonly asker: BotRef;
  readonly target: BotRef;
  readonly chain: AskChain;
  readonly targetChain: AskChain | null;
}): string | null => {
  if (asker.id === target.id) return "You can't ask yourself. Pick another bot from bots_list.";
  if (chain.askers.length >= MAX_ASK_DEPTH)
    return `You're answering a question passed along by ${chain.askers.map((b) => b.name).join(" → ")}, and asks only go ${MAX_ASK_DEPTH} bots deep. Answer it yourself with what you know.`;
  if (chain.askers.some((b) => b.id === target.id))
    return `${target.name} is waiting for your answer (it asked you), so asking it back would loop. Answer it yourself.`;
  if (targetChain?.roots.some((r) => chain.roots.includes(r)))
    return `${target.name} is already working on a request from this same chain of asks, so asking it now would loop. Answer it yourself, or ask another bot.`;
  return null;
};

/** What the asked bot reads before the question (the chat shows just the question). */
export const askNote = (asker: string) =>
  `(This message is from your teammate bot "${asker}", which asked you with ask_bot; it isn't from the user. Your reply in this turn goes back to ${asker}, so answer it directly and completely in your final message.)`;

/**
 * An asked turn's answer: its last assistant messages after its last tool call (a bot's final
 * reply can come in a few messages), or, if it ended on a tool call, its last message.
 */
export class TurnReply {
  private texts: Array<{ readonly id: string; text: string }> = [];
  private last = "";
  private readonly tools = new Set<string>();

  message(itemId: string, text: string) {
    const existing = this.texts.find((t) => t.id === itemId);
    if (existing) existing.text = text;
    else this.texts.push({ id: itemId, text });
    this.last = text;
  }

  /** A tool call: text before a new one was the bot thinking aloud, not its answer. */
  tool(itemId: string) {
    if (this.tools.has(itemId)) return;
    this.tools.add(itemId);
    this.texts = [];
  }

  get text(): string {
    const after = this.texts
      .map((t) => t.text.trim())
      .filter(Boolean)
      .join("\n\n");
    return after || this.last.trim();
  }
}

/**
 * Whether the chat `from` is (through asks that are out) waiting on the chat `to`. `edges` are the
 * asks out: each asking chat waits on the chat it asked.
 */
export const waitsOn = (
  edges: ReadonlyArray<{ readonly from: string; readonly to: string }>,
  from: string,
  to: string,
): boolean => {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const at = stack.pop()!;
    if (at === to) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const e of edges) if (e.from === at) stack.push(e.to);
  }
  return false;
};
