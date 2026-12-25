import { type Card, CRON_SILENT, shownCard, type Thread } from "@open-bot/contracts";

import { markdownPreview } from "../lib/preview.ts";
import { PLAIN, type Work, wittyPhrase } from "./phrases.ts";
import { isQueued, type ChatItem, type Reactions, type ThreadView } from "./threadReducer.ts";

/**
 * How a thread is presented: no tool log by default. Each turn's tool calls and
 * reasoning fold into one quiet "Show activity (N steps)" block; computer use becomes one compact
 * "Computer · Done" line; a short status phrase says what the bot is doing right now.
 *
 * Only a turn's final reply is a message. Text the bot writes along the way ("Checking the
 * config…") is a note in the activity fold: any text followed by more work in the same turn, and
 * all text of a turn that's still running (it can't be known to be final yet, and showing it only
 * to fold it away a moment later would flicker).
 */
export type ToolItem = Extract<ChatItem, { type: "tool" }>;
export type StepItem = Extract<ChatItem, { type: "tool" | "reasoning" | "assistant" }>;
export type MessageItem = Exclude<ChatItem, { type: "tool" | "reasoning" }>;

export type Block =
  | {
      readonly type: "item";
      readonly id: string;
      readonly item: MessageItem;
      /** A turn that failed: the cron it was for. */
      readonly cron?: string;
    }
  | {
      readonly type: "activity";
      readonly id: string;
      readonly steps: ReadonlyArray<StepItem>;
      readonly live: boolean;
    }
  | {
      readonly type: "computer";
      readonly id: string;
      readonly status: "running" | "done" | "failed";
      readonly count: number;
    }
  | {
      readonly type: "memory";
      readonly id: string;
      readonly action: MemoryAction;
      readonly text: string;
    }
  | ({ readonly type: "ask"; readonly id: string } & AskLine)
  | ({ readonly type: "group"; readonly id: string } & GroupLine)
  | { readonly type: "card"; readonly id: string; readonly card: Card }
  | { readonly type: "time"; readonly id: string; readonly at: number }
  /** A cron's report follows (its instruction and work stay out of the chat). */
  | { readonly type: "cron"; readonly id: string; readonly name: string };

/** Which side of the conversation a block sits on, for 4px-vs-12px grouping. */
export const blockSide = (block: Block): "user" | "bot" | "center" => {
  if (block.type === "time") return "center";
  if (block.type === "cron") return "bot";
  if (block.type !== "item") return "bot";
  switch (block.item.type) {
    case "user":
      return "user";
    case "assistant":
    case "approval":
    case "secret":
      return "bot";
    default:
      return "center";
  }
};

const COMPUTER_TOOL = /(?:^|[_.\s-])open[-_]computer(?:[_.\s-]|$)|^computer_[a-z]/i;

/** `mcp__open-computer__computer_click` (Claude) or `open_computer.computer_click` (Codex). */
export const isComputerTool = (item: Pick<ToolItem, "kind" | "title">): boolean =>
  item.kind === "mcp" && COMPUTER_TOOL.test(item.title);

const MEMORY_SERVER = /open[-_]memory/i;

export const isMemoryTool = (item: Pick<ToolItem, "kind" | "title">): boolean =>
  item.kind === "mcp" && MEMORY_SERVER.test(item.title);

export type MemoryAction = "Remembered" | "Updated memory" | "Forgot" | "Used vault item";

/** What a quiet line in the transcript says: "Remembered · prefers pnpm". */
export interface MemoryLine {
  readonly action: MemoryAction;
  readonly text: string;
}

/**
 * A finished vault_use → "Used vault item · GitHub" (every use shows, whether or not the user was
 * asked). The item's real name comes from the tool's reply, else what the bot asked for.
 */
export function vaultLine(item: ToolItem): MemoryLine | null {
  if (!isMemoryTool(item) || item.status !== "completed" || !/vault_use/.test(item.title))
    return null;
  const output = item.output ?? "";
  const named = /Using vault item "([^"\n]*)"/.exec(output)?.[1];
  if (!named && !output.startsWith("Using vault item")) return null;
  let asked = "";
  try {
    asked = String((JSON.parse(item.input) as { name?: unknown }).name ?? "");
  } catch {
    asked = /"name"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(item.input)?.[1] ?? "";
  }
  return { action: "Used vault item", text: (named ?? asked).trim() };
}

/**
 * A finished memory write → the quiet line shown in the transcript. Reads (search/list) stay in
 * the activity fold. Null when it isn't a successful write.
 * Also a vault use (`vaultLine`).
 */
export function memoryLine(item: ToolItem): MemoryLine | null {
  if (!isMemoryTool(item) || item.status !== "completed") return null;
  if (/vault_use/.test(item.title)) return vaultLine(item);
  const op = /memory_(save|update|forget)/.exec(item.title)?.[1];
  if (!op) return null;
  if (op === "forget") {
    const forgot = /^Forgot:\s*(.*)$/s.exec(item.output?.trim() ?? "")?.[1];
    return { action: "Forgot", text: forgot?.trim() || "a memory" };
  }
  let fact = "";
  try {
    fact = String((JSON.parse(item.input) as { fact?: unknown }).fact ?? "");
  } catch {
    fact = /"fact"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(item.input)?.[1] ?? "";
  }
  if (!fact && (item.output ?? "").startsWith("Already remembered")) return null;
  return { action: op === "save" ? "Remembered" : "Updated memory", text: fact.trim() };
}

/** One bot asking another (ask_bot): "Asked Research · what's the status of…". */
export interface AskLine {
  /** The asked bot's name, as the asking bot wrote it (look it up case-insensitively). */
  readonly botName: string;
  readonly question: string;
  readonly status: "running" | "done" | "failed";
  /** Its answer once it's in, or why there's none (it timed out, was stopped, refused). */
  readonly reply: string | null;
}

/** A field of a tool's JSON input, even when the input was cut short. */
const inputField = (input: string, field: string): string => {
  try {
    return String((JSON.parse(input) as Record<string, unknown>)[field] ?? "");
  } catch {
    const raw = new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`).exec(input)?.[1] ?? "";
    try {
      return JSON.parse(`"${raw}"`) as string;
    } catch {
      return raw;
    }
  }
};

export const isAskTool = (item: Pick<ToolItem, "kind" | "title">): boolean =>
  isMemoryTool(item) && /ask_bot/.test(item.title);

/** An ask_bot call → its row in the asking bot's chat (shown while it waits, too). */
export function askLine(item: ToolItem): AskLine | null {
  if (!isAskTool(item)) return null;
  const output = item.output?.trim() ?? "";
  const answered = /^[^\n]*? replied:\n\n([\s\S]*)$/.exec(output);
  return {
    botName: inputField(item.input, "name").trim(),
    question: inputField(item.input, "message").trim(),
    status: item.status === "running" ? "running" : answered ? "done" : "failed",
    reply: item.status === "running" ? null : answered ? answered[1]!.trim() : output || null,
  };
}

/** A bot created, changed or posted in a group chat: a row that opens it. */
export interface GroupLine {
  readonly action: "Created group chat" | "Updated group chat" | "Posted in";
  readonly name: string;
  readonly groupId: string;
}

/** A finished group_chat_create / _update / _post → its row; null for anything else. */
export function groupToolLine(item: ToolItem): GroupLine | null {
  if (!isMemoryTool(item) || item.status !== "completed") return null;
  if (!/group_chat_(create|update|post)/.test(item.title)) return null;
  const done = /^(Created|Updated|Posted in) the group chat "((?:[^"\\]|\\.)*)" \(([\w-]+)\)/.exec(
    item.output?.trim() ?? "",
  );
  if (!done) return null;
  return {
    action:
      done[1] === "Posted in" ? "Posted in" : `${done[1] as "Created" | "Updated"} group chat`,
    name: done[2]!.replace(/\\(.)/g, "$1"),
    groupId: done[3]!,
  };
}

export const isCardTool = (item: Pick<ToolItem, "kind" | "title">): boolean =>
  isMemoryTool(item) && /show_card/.test(item.title);

/** A `react` call: what shows is the emoji on the message, not the call. */
const isReactTool = (item: Pick<ToolItem, "kind" | "title">): boolean =>
  isMemoryTool(item) && /(?:^|[^a-z])react$/.test(item.title);

/** A `show_card` call → its card, once it's shown. */
const cardBlock = (item: ToolItem): Extract<Block, { type: "card" }> | null => {
  const card = item.status === "completed" ? shownCard(item.output) : null;
  return card && { type: "card", id: `card:${item.id}`, card };
};

/** The first line of a message, for one-line rows. */
export const firstLine = (text: string): string => text.trim().split("\n")[0]?.trim() ?? "";

/** Seconds or milliseconds → milliseconds. */
export const toMs = (at: number): number => (at < 1e12 ? at * 1000 : at);

const TIME_GAP_MS = 20 * 60_000;

const isStep = (item: ChatItem): item is Extract<ChatItem, { type: "tool" | "reasoning" }> =>
  item.type === "tool" || item.type === "reasoning";

/** Work that makes the text before it a note along the way. A card is part of the answer, not work. */
const isWork = (item: ChatItem): boolean =>
  isStep(item) && !(item.type === "tool" && (isCardTool(item) || isReactTool(item)));

/** Someone's reaction on a message, for the chip under it. */
export interface ShownReaction {
  readonly emoji: string;
  /** Who: "You", or the bots' names. */
  readonly by: string;
  readonly mine: boolean;
}
export const shownReactions = (
  reactions: Reactions | undefined,
  nameOf: (who: string) => string,
): ReadonlyArray<ShownReaction> => {
  const byEmoji = new Map<string, string[]>();
  for (const [who, emoji] of Object.entries(reactions ?? {}))
    byEmoji.set(emoji, [...(byEmoji.get(emoji) ?? []), who]);
  return [...byEmoji].map(([emoji, people]) => ({
    emoji,
    by: people.map((who) => (who === "user" ? "You" : nameOf(who))).join(", "),
    mine: people.includes("user"),
  }));
};

/** What a turn begins with: your message, or, when it acts on a reaction, only its start. */
const startsTurn = (item: ChatItem, view: ThreadView): boolean =>
  item.type === "turn" || (item.type === "user" && !isQueued(item, view));

/** Assistant text that isn't its turn's final reply (see the note at the top). */
export function interimAssistantIds(view: ThreadView): Set<string> {
  const interim = new Set<string>();
  let turn: ChatItem[] = [];
  const settle = (live: boolean) => {
    let laterStep = live;
    for (let i = turn.length - 1; i >= 0; i--) {
      const item = turn[i]!;
      if (item.type === "assistant" && laterStep) interim.add(item.id);
      if (isWork(item)) laterStep = true;
    }
  };
  for (const id of view.order) {
    const item = view.items[id];
    if (!item) continue;
    if (startsTurn(item, view)) {
      settle(false);
      turn = [];
      continue;
    }
    turn.push(item);
  }
  settle(view.activeTurnId !== null);
  return interim;
}

export function buildBlocks(view: ThreadView): Block[] {
  const blocks: Block[] = [];
  const interim = interimAssistantIds(view);
  let lastAt: number | null = null;
  // Per-turn accumulators, reset at every user message.
  let activity: { index: number; steps: StepItem[] } | null = null;
  let computer: { index: number; tools: ToolItem[] } | null = null;

  const stamp = (at: number, id: string) => {
    const ms = toMs(at);
    if (lastAt === null || ms - lastAt > TIME_GAP_MS) {
      blocks.push({ type: "time", id: `time:${id}`, at: ms });
    }
    lastAt = ms;
  };

  // A cron run (docs: crons) stays out of the chat: its instruction, its steps and notes, and a
  // reply with nothing to report. A real report shows, under a "Cron · name" caption.
  let cronTurn: { readonly name: string } | null = null;
  /** Its cards wait for the report they go with. */
  let cronCards: Block[] = [];
  for (const id of view.order) {
    const item = view.items[id];
    if (!item) continue;
    if (startsTurn(item, view)) {
      activity = null;
      computer = null;
      cronTurn = item.type === "user" && item.cron ? { name: item.cron.name } : null;
      cronCards = [];
    }
    if (item.type === "turn") continue;
    if (item.type === "user" && item.cron) continue;
    if (item.type === "tool" && isReactTool(item)) continue;
    // A card stands on its own; one that failed says nothing (the bot was told why).
    if (item.type === "tool" && isCardTool(item)) {
      const card = cardBlock(item);
      if (card && cronTurn) cronCards.push(card);
      else if (card) {
        stamp(item.at, item.id);
        blocks.push(card);
      }
      continue;
    }
    if (cronTurn) {
      if (isStep(item)) continue;
      if (item.type === "assistant") {
        if (interim.has(item.id) || item.text.trim() === CRON_SILENT) continue;
        if (!blocks.some((b) => b.id === `cron:${item.id}`))
          blocks.push({ type: "cron", id: `cron:${item.id}`, name: cronTurn.name });
        blocks.push(...cronCards.splice(0));
      }
    }
    if (isStep(item) || (item.type === "assistant" && interim.has(item.id))) {
      if (!activity) {
        if (blocks.length === 0) stamp(item.at, item.id);
        activity = { index: blocks.length, steps: [] };
        blocks.push({ type: "activity", id: `activity:${item.id}`, steps: [], live: false });
      }
      activity.steps.push(item);
      const remembered = item.type === "tool" ? memoryLine(item) : null;
      if (remembered && !blocks.some((b) => b.id === `memory:${item.id}`)) {
        blocks.push({ type: "memory", id: `memory:${item.id}`, ...remembered });
      }
      const asked = item.type === "tool" ? askLine(item) : null;
      if (asked && !blocks.some((b) => b.id === `ask:${item.id}`)) {
        blocks.push({ type: "ask", id: `ask:${item.id}`, ...asked });
      }
      const grouped = item.type === "tool" ? groupToolLine(item) : null;
      if (grouped && !blocks.some((b) => b.id === `group:${item.id}`)) {
        blocks.push({ type: "group", id: `group:${item.id}`, ...grouped });
      }
      if (item.type === "tool" && isComputerTool(item)) {
        if (!computer) {
          computer = { index: blocks.length, tools: [] };
          blocks.push({ type: "computer", id: `computer:${item.id}`, status: "running", count: 0 });
        }
        computer.tools.push(item);
      }
      const a: { index: number; steps: StepItem[] } = activity;
      const current = blocks[a.index];
      if (current?.type === "activity") {
        blocks[a.index] = { ...current, steps: [...a.steps] };
      }
      if (computer) {
        const c: { index: number; tools: ToolItem[] } = computer;
        const block = blocks[c.index];
        if (block?.type === "computer") {
          const running = c.tools.some((t) => t.status === "running");
          const last = c.tools.at(-1);
          const failed = last?.status === "failed" && !last.denied;
          blocks[c.index] = {
            ...block,
            count: c.tools.length,
            status: running ? "running" : failed ? "failed" : "done",
          };
        }
      }
      continue;
    }
    stamp(item.at, item.id);
    // Nobody was there when a cron started: a failure says which one it was.
    const cron = item.type === "turnError" ? cronTurn?.name : undefined;
    blocks.push({ type: "item", id: item.id, item, ...(cron ? { cron } : {}) });
  }

  // Only the active turn (after the last user message) can still be live / running.
  const turnStart =
    view.activeTurnId === null
      ? blocks.length
      : blocks.findLastIndex(
          (b) => b.type === "item" && b.item.type === "user" && !isQueued(b.item, view),
        ) + 1;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const live = i >= turnStart;
    if (b?.type === "activity" && b.live !== live) blocks[i] = { ...b, live };
    if (b?.type === "computer" && b.status === "running" && !live) {
      blocks[i] = { ...b, status: "done" };
    }
  }
  return blocks;
}

/** What a chat says about a turn that didn't end well. */
export function turnErrorText(
  { status, error }: Pick<Extract<ChatItem, { type: "turnError" }>, "status" | "error">,
  cron?: string,
): string {
  if (status === "interrupted")
    return `${cron ? `“${cron}” was stopped` : "Stopped"}${error ? `: ${error}` : ""}`;
  const why = error ?? "The turn failed.";
  return cron ? `“${cron}” didn’t finish. ${error ?? ""}`.trim() : why;
}

/** A block of a group chat, and whose it is. */
export interface GroupBlock {
  readonly block: Block;
  /** The bot it's from; null for the user's messages, times and news. */
  readonly from: string | null;
  /** The first of a run by one bot (it carries the name), and the last (the avatar). */
  readonly first: boolean;
  readonly last: boolean;
}

/**
 * A group chat's blocks. Simpler than `buildBlocks`: the gateway posts each member's turn whole
 * (its steps, then its message), so nothing here is live or interim.
 */
export function buildGroupBlocks(view: ThreadView): GroupBlock[] {
  const out: Array<{ block: Block; from: string | null }> = [];
  let lastAt: number | null = null;
  /** The fold the current bot's steps go into, until its message or someone else's. */
  let steps: { index: number; from: string | null } | null = null;
  const push = (block: Block, from: string | null) => out.push({ block, from });

  for (const id of view.order) {
    const item = view.items[id];
    if (!item || item.type === "turn") continue;
    const from = ("from" in item ? item.from : undefined) ?? null;
    const at = toMs(item.at);
    if (lastAt === null || at - lastAt > TIME_GAP_MS) {
      push({ type: "time", id: `time:${item.id}`, at }, null);
      steps = null;
    }
    lastAt = at;
    if (!isStep(item)) {
      steps = null;
      push({ type: "item", id: item.id, item }, from);
      continue;
    }
    if (item.type === "tool" && isReactTool(item)) continue;
    if (item.type === "tool" && isCardTool(item)) {
      const card = cardBlock(item);
      if (card) push(card, from);
      continue;
    }
    if (!steps || steps.from !== from) {
      steps = { index: out.length, from };
      push({ type: "activity", id: `activity:${item.id}`, steps: [], live: false }, from);
    }
    const fold = out[steps.index]!;
    if (fold.block.type === "activity")
      out[steps.index] = { from, block: { ...fold.block, steps: [...fold.block.steps, item] } };
    if (item.type !== "tool") continue;
    const remembered = memoryLine(item);
    if (remembered) push({ type: "memory", id: `memory:${item.id}`, ...remembered }, from);
    const asked = askLine(item);
    if (asked) push({ type: "ask", id: `ask:${item.id}`, ...asked }, from);
    const grouped = groupToolLine(item);
    if (grouped) push({ type: "group", id: `group:${item.id}`, ...grouped }, from);
    if (isComputerTool(item)) {
      const status = item.status === "failed" && !item.denied ? "failed" : "done";
      const i = out.findIndex((b, n) => n > steps!.index && b.block.type === "computer");
      const known = out[i]?.block;
      if (known?.type === "computer")
        out[i] = { from, block: { ...known, status, count: known.count + 1 } };
      else push({ type: "computer", id: `computer:${item.id}`, status, count: 1 }, from);
    }
  }
  return out.map((b, i) => ({
    ...b,
    first: b.from !== null && out[i - 1]?.from !== b.from,
    last: b.from !== null && out[i + 1]?.from !== b.from,
  }));
}

/** Items after the last user message: the current (or most recent) turn. */
export function currentTurnItems(view: ThreadView): ChatItem[] {
  const out: ChatItem[] = [];
  for (let i = view.order.length - 1; i >= 0; i--) {
    const item = view.items[view.order[i] ?? ""];
    if (!item) continue;
    if (startsTurn(item, view)) break;
    out.unshift(item);
  }
  return out;
}

/** The running turn is a cron run, which works quietly (no "Thinking…" in the chat). */
export function quietCronTurn(view: ThreadView | undefined): boolean {
  if (!view || view.activeTurnId === null) return false;
  const first = currentTurnItems(view)[0];
  return first?.type === "user" && first.cron !== undefined;
}

/** The bot is using computer tools right now (drives the purple monitor icon). */
export function computerActive(view: ThreadView | undefined): boolean {
  if (!view || view.activeTurnId === null) return false;
  return currentTurnItems(view).some(
    (i) => i.type === "tool" && i.status === "running" && isComputerTool(i),
  );
}

/** What the current turn began with, when it's loaded. */
function turnStart(view: ThreadView | undefined): ChatItem | undefined {
  const start = view?.order.findLast((id) => {
    const item = view.items[id];
    return item !== undefined && startsTurn(item, view);
  });
  return start === undefined ? undefined : view?.items[start];
}

/** When the current turn began: its first message's time, or 0 when that isn't known. */
export const turnStartedAt = (view: ThreadView | undefined): number => turnStart(view)?.at ?? 0;

export interface WorkingPhrase {
  readonly work: Work;
  /** What the line says. */
  readonly text: string;
  /** The same in plain words, for screen readers. */
  readonly plain: string;
  /** Generic phrases wait ~1s before showing, so quick turns don't flicker. */
  readonly generic: boolean;
  /** Hover detail: the current action. */
  readonly detail: string;
}

export function workForTool(tool: Pick<ToolItem, "kind" | "title">): Work {
  if (isComputerTool(tool)) return "computer";
  if (/request_secret/.test(tool.title)) return "secret";
  if (isCardTool(tool)) return "card";
  if (isReactTool(tool)) return "react";
  if (/vault_(use|list)/.test(tool.title)) return "vault";
  if (/cron_(create|update|delete)/.test(tool.title)) return "cron";
  if (/ask_bot/.test(tool.title)) return "askBot";
  if (/bots_list/.test(tool.title)) return "bots";
  if (/bot_create/.test(tool.title)) return "newBot";
  if (/group_chat_/.test(tool.title)) return "group";
  if (isMemoryTool(tool)) return /memory_(search|list)/.test(tool.title) ? "remember" : "memorize";
  return tool.kind;
}

/** What the bot is doing. `step` (usePhraseStep) picks a witty line; without it, it's plain. */
export function workingPhrase(view: ThreadView | undefined, step?: number): WorkingPhrase {
  const items = view ? currentTurnItems(view) : [];
  const running = items.findLast((i): i is ToolItem => i.type === "tool" && i.status === "running");
  const last = items.at(-1);
  const work = running
    ? workForTool(running)
    : last?.type === "assistant" && last.streaming
      ? "writing"
      : "thinking";
  const plain = PLAIN[work];
  // Not the turn's id: that comes a moment after the message, and would change the line.
  const seed = turnStart(view)?.id ?? view?.threadId ?? "";
  return {
    work,
    text: step === undefined ? plain : wittyPhrase(work, seed, step),
    plain,
    generic: !running,
    detail: running?.input ? `${running.title}: ${running.input}` : (running?.title ?? plain),
  };
}

/** The roster row's second line: status first, then the last message. */
export function rowStatusLine(
  thread: Pick<Thread, "status" | "lastMessagePreview"> | undefined,
  view: ThreadView | undefined,
  step?: number,
): { readonly text: string; readonly tone: "normal" | "attention" | "error" } {
  if (!thread) return { text: "No messages yet", tone: "normal" };
  switch (thread.status) {
    case "waiting":
      return { text: "Permission required", tone: "attention" };
    case "running":
      return { text: `${workingPhrase(view, step).text}…`, tone: "normal" };
    case "error":
      return {
        text: markdownPreview(thread.lastMessagePreview) || "Something went wrong",
        tone: "error",
      };
    case "idle":
      return {
        text: markdownPreview(thread.lastMessagePreview) || "No messages yet",
        tone: "normal",
      };
  }
}

const MCP_TITLE = /^mcp__(.+?)__(.+)$/;
const DOTTED_TITLE = /^([\w-]+)\.([\w-]+)$/;

const humanize = (name: string): string => name.replace(/^computer_/, "").replace(/[_-]+/g, " ");

/** Splits `mcp__server__tool` (Claude) / `server.tool` (Codex) into readable parts. */
export function splitToolTitle(title: string): { server: string; tool: string } | null {
  const m = MCP_TITLE.exec(title) ?? DOTTED_TITLE.exec(title);
  return m?.[1] && m[2] ? { server: m[1], tool: m[2] } : null;
}

const isComputerServer = (server: string) => /^open[-_]computer$/i.test(server);

/** "mcp__open-computer__computer_click" → "Computer · click"; "github.search" → "github · search". */
export function friendlyToolTitle(title: string): string {
  const parts = splitToolTitle(title);
  if (!parts) return title;
  const server = isComputerServer(parts.server) ? "Computer" : parts.server;
  return `${server} · ${humanize(parts.tool)}`;
}

/**
 * One sentence for the approval card: "{Bot} wants to run a command".
 * Gateway titles look like "Run a command", "Apply file changes", "Use mcp__x__y", "Allow x tool".
 */
export function approvalSentence(botName: string, title: string, detail = ""): string {
  const use = /^Use (.+)$/.exec(title);
  const allow = /^Allow (.+?)(?: tool)?$/.exec(title);
  const target = use?.[1] ?? allow?.[1];
  if (target !== undefined) {
    const parts = splitToolTitle(target);
    const server = parts?.server ?? target;
    if (isComputerServer(server)) {
      // Codex names the tool only in the request's text ("…run tool computer_click…").
      const tool = parts?.tool ?? /\b(computer_[a-z_]+)\b/.exec(detail)?.[1];
      return tool
        ? `${botName} wants to use your computer (${humanize(tool)})`
        : `${botName} wants to use your computer`;
    }
    if (target === "tool call") return `${botName} wants to use a tool`;
    return `${botName} wants to use ${parts ? friendlyToolTitle(target) : target}`;
  }
  const lower = title ? title.charAt(0).toLowerCase() + title.slice(1) : "do something";
  return `${botName} wants to ${lower}`;
}

const IRREVERSIBLE =
  /\brm\s+-[a-z]*[rf]|\bgit\s+(push|reset\s+--hard|clean\s+-[a-z]*f)|--force\b|\bdrop\s+(table|database)\b|\bmkfs\b|\bdd\s+if=|\bshred\b|\btruncate\b/i;

/** Plain-text warning for obviously destructive commands. */
export const approvalWarning = (detail: string): string | null =>
  IRREVERSIBLE.test(detail) ? "This can't be undone." : null;

/** Present the same approval request in both clients. */
export function approvalPresentation(
  item: Extract<ChatItem, { type: "approval" }>,
  botName: string,
) {
  const cwd = /^in (.+)$/m.exec(item.detail)?.[1];
  const sentence =
    item.kind === "command"
      ? `Run a command${cwd ? ` in ${cwd}` : ""}`
      : item.kind === "file"
        ? item.title === "Use Read"
          ? "Read a file"
          : "Edit files"
        : approvalSentence(botName, item.title, item.detail);
  const detail = item.detail
    .split("\n")
    .filter((line) => !cwd || line !== `in ${cwd}`)
    .join("\n")
    .trim();
  return { sentence, detail, warning: approvalWarning(item.detail) };
}
