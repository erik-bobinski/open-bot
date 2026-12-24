import { NAMING_TEAMMATES } from "./memory/memoryDb.ts";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";

import {
  type ActivityEvent,
  type AttachmentUpload,
  type Citation,
  type Cron,
  CRON_SILENT,
  type CronWithRuns,
  MAX_CITATION_CHARS,
  MAX_CITATIONS,
  appAppliesTo,
  type ApprovalDecision,
  type Avatar,
  AVATAR_SHAPES,
  AVATAR_COLOR_NAMES,
  type Bot,
  type BotInput,
  GatewayError,
  type GatewaySettings,
  type Group,
  type GroupInput,
  type GroupsEvent,
  matchRule,
  suggestRules,
  NotFoundError,
  type ProviderKind,
  reactionFor,
  REACTIONS,
  type Thread,
  type SecretField,
  type ThreadEvent,
  type ThreadEventEnvelope,
  type ThreadStatus,
  type ThreadStreamItem,
  sameAvatar,
  unusedAvatar,
  VAULT_APPROVAL_TITLE,
} from "@open-bot/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import { appsStamp } from "./apps.ts";
import { Attachments, type SavedAttachment } from "./attachments.ts";
import {
  ASK_TIMEOUT_MS,
  type AskChain,
  askedChain,
  askNote,
  askRefusal,
  type BotRef,
  chainOf,
  MAX_ASK_CHARS,
  TurnReply,
  waitsOn,
} from "./botAsk.ts";
import { catchUp } from "./catchUp.ts";
import { nextRun, parseCron, validateCron } from "./cronSchedule.ts";
import { releaseBot } from "./desktopLocks.ts";
import {
  mayBeSilent,
  REACTION_MEANS,
  reactionNote,
  reactionsIn,
  reactionTurn,
  withoutSilence,
} from "./groups/groupTalk.ts";
import { makeRooms, type Rooms, type SeatResult } from "./groups/rooms.ts";
import type { AgentHooks, AgentSession, ApprovalRequest } from "./providers/adapter.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { plainText, Push } from "./push.ts";
import {
  FILE_TTL_MS,
  maskSecrets,
  removeSecretFiles,
  WAIT_MS,
  writeSecretFiles,
} from "./secrets.ts";
import { Store } from "./store.ts";
import { Vault } from "./vault.ts";

/**
 * The bot/thread runtime: turns RPC commands into provider turns, normalizes provider output
 * into persisted `ThreadEvent`s, fans them out to every connected client, and brokers
 * approvals (any client can answer; first answer wins).
 */
/** Longer than a restart takes, with a backup before it and bots' desktops closing. */
const PAUSE_MS = 60_000;

export interface OrchestratorShape {
  readonly activity: Stream.Stream<ActivityEvent>;
  readonly createBot: (input: BotInput) => Effect.Effect<Bot, GatewayError>;
  readonly updateBot: (
    botId: string,
    input: BotInput,
  ) => Effect.Effect<Bot, GatewayError | NotFoundError>;
  readonly deleteBot: (botId: string) => Effect.Effect<void, NotFoundError>;

  // ── group chats (groups/rooms.ts) ──
  // A group's id works as a thread id in subscribe, history, send, interrupt, respondApproval and
  // provideSecret.
  readonly groups: Stream.Stream<GroupsEvent>;
  readonly createGroup: (input: GroupInput) => Effect.Effect<Group, GatewayError>;
  readonly updateGroup: (
    groupId: string,
    input: GroupInput,
  ) => Effect.Effect<Group, GatewayError | NotFoundError>;
  readonly deleteGroup: (groupId: string) => Effect.Effect<void, NotFoundError>;
  /** The bots' group chat tools (list / create / update / post), for one bot. */
  readonly groupTool: (
    botId: string,
    threadId: string | null,
    op: string,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<unknown, NotFoundError | GatewayError>;

  readonly createThread: (
    botId: string,
    title: string | null,
  ) => Effect.Effect<Thread, NotFoundError>;
  readonly deleteThread: (threadId: string) => Effect.Effect<void, NotFoundError>;
  readonly subscribe: (
    threadId: string,
    afterSeq: number,
    tail?: number,
  ) => Stream.Stream<ThreadStreamItem, NotFoundError>;
  readonly history: (
    threadId: string,
    beforeSeq: number,
    limit: number,
  ) => Effect.Effect<
    { readonly events: ReadonlyArray<ThreadEventEnvelope>; readonly firstSeq: number },
    NotFoundError
  >;
  readonly send: (
    threadId: string,
    text: string,
    uploads: ReadonlyArray<AttachmentUpload>,
    citations?: ReadonlyArray<Citation>,
    from?: {
      /** The app's id for it. The same one again isn't sent twice. */
      readonly id?: string;
      /** Sent by a cron: marked as such, and always queued (never steered into another task). */
      readonly cron?: { readonly id: string; readonly name: string };
    },
  ) => Effect.Effect<void, GatewayError | NotFoundError>;
  /**
   * threads.react: the user's reaction to a bot's message; null takes it back. The bot hears of it a
   * moment later, and can act on it, answer, or leave it at that.
   */
  readonly react: (
    threadId: string,
    itemId: string,
    emoji: string | null,
  ) => Effect.Effect<void, NotFoundError | GatewayError>;
  /**
   * react: a bot's reaction to the user's latest message in the chat its call came from (or the
   * latest with `words` in it). Gives back that message's text.
   */
  readonly reactAs: (
    botId: string,
    threadId: string | null,
    emoji: string,
    words: string,
  ) => Effect.Effect<string, NotFoundError | GatewayError>;
  readonly interrupt: (threadId: string) => Effect.Effect<void, NotFoundError>;
  /**
   * The gateway is about to restart for an update: nothing new starts from here on, so that nothing
   * is cut off. Messages are turned away (the app keeps what was typed) and crons wait. Done once the
   * messages on their way in are there. Ends by itself when there's no restart after all.
   */
  readonly pause: Effect.Effect<void>;
  readonly resume: Effect.Effect<void>;
  /** Bots in a turn, from the moment their message is in. */
  readonly atWork: Effect.Effect<ReadonlyArray<string>>;
  readonly respondApproval: (
    threadId: string,
    requestId: string,
    decision: ApprovalDecision,
  ) => Effect.Effect<void, NotFoundError>;
  /**
   * A bot's request_secret: shows a card in the chat it's working in (`threadId`, from its tools'
   * command line; a bot can be busy in its own chat and in groups at once) and waits.
   */
  readonly requestSecret: (
    botId: string,
    threadId: string | null,
    request: {
      readonly label: string;
      readonly reason: string;
      readonly fields: ReadonlyArray<SecretField>;
    },
  ) => Effect.Effect<SecretOutcome, NotFoundError | GatewayError>;
  /**
   * A bot's vault_use: unless the item says bots can use it without asking, shows an approval
   * card and waits; then writes its values to private files and returns their paths.
   */
  readonly useVault: (
    botId: string,
    threadId: string | null,
    query: string,
  ) => Effect.Effect<VaultUse, NotFoundError | GatewayError>;
  /** The user's answer to a secret card: values by field name, or null to decline. */
  readonly provideSecret: (
    threadId: string,
    requestId: string,
    values: Readonly<Record<string, string>> | null,
  ) => Effect.Effect<void, NotFoundError | GatewayError>;

  // ── connected bots ──
  /** bots_list: the other bots this one can ask (what they're for, never their memory). */
  readonly listTeammates: (botId: string) => Effect.Effect<ReadonlyArray<Teammate>, NotFoundError>;
  /**
   * bot_create: a new bot of the user's, made by this one, with a look nobody has yet. It has full
   * access like any new bot; when its maker has less, the user is asked first, or a bot that has to
   * ask could make one that doesn't and work through it.
   */
  readonly createTeammate: (
    botId: string,
    threadId: string | null,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<Bot, NotFoundError | GatewayError>;
  /**
   * ask_bot: sends `message` into the named bot's chat as a message from this bot, waits for that
   * turn to finish (queued behind one that's running, approvals asked in its chat as usual) and
   * returns its reply. Refuses asks that would loop (botAsk.ts).
   */
  readonly askBot: (
    botId: string,
    threadId: string | null,
    name: string,
    message: string,
  ) => Effect.Effect<AskResult, NotFoundError | GatewayError>;

  // ── crons ──
  /** A bot's crons with their recent runs (Bot details). */
  readonly listCrons: (botId: string) => Effect.Effect<ReadonlyArray<CronWithRuns>, NotFoundError>;
  readonly setCronActive: (cronId: string, active: boolean) => Effect.Effect<void, NotFoundError>;
  /** Run now ("Test"): real work, like a scheduled run. */
  readonly testCron: (cronId: string) => Effect.Effect<void, NotFoundError | GatewayError>;
  readonly deleteCron: (cronId: string) => Effect.Effect<void, NotFoundError>;
  /** The bots' cron tools (create / list / update / delete), for one bot. */
  readonly cronTool: (
    botId: string,
    op: string,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<unknown, NotFoundError | GatewayError>;
}

export class Orchestrator extends Context.Service<Orchestrator, OrchestratorShape>()(
  "open-bot/Orchestrator",
) {}

interface LiveSession {
  readonly session: AgentSession;
  readonly botUpdatedAt: number;
  /** The connected apps it started with (appsStamp): when they change, it restarts. */
  readonly appsStamp: string;
  /** What it was told about the group chat it's in ("" for a bot's own chat). */
  readonly group: string;
  /** Detach the adapter's hooks: a session we closed on purpose must not write to the thread. */
  readonly dispose: () => void;
}

/** Another bot, as bots_list shows it. */
export interface Teammate {
  readonly name: string;
  readonly avatar: Avatar;
  /** What it's for: the first line of its instructions. */
  readonly about: string;
  readonly provider: string;
  readonly model: string | null;
  /** In a turn right now (an ask waits for it). */
  readonly working: boolean;
}

/** How an ask_bot call ended; `reply` is the asked bot's answer (its turn's final reply). */
export interface AskResult {
  readonly bot: string;
  readonly threadId: string;
  readonly status: "completed" | "interrupted" | "failed" | "timeout";
  readonly reply: string;
  readonly error: string | null;
}

type TurnOutcome = Pick<AskResult, "status" | "error">;

interface PendingApproval {
  readonly threadId: string;
  readonly resolve: (d: ApprovalDecision) => void;
}

const DEFAULT_TITLE = "New thread";
const PROVIDER_KINDS: ReadonlyArray<ProviderKind> = ["codex", "claude", "antigravity"];

/** One user message on its way to the provider. */
interface Pending {
  /** The chat's own record of it: what the agent is about to read, so it hasn't missed it. */
  readonly itemIds: ReadonlyArray<string>;
  readonly text: string;
  readonly files: ReadonlyArray<SavedAttachment>;
  /** A cron's run: its turn is quiet unless the bot has something to report. */
  readonly cron?: boolean;
  /** ask_bot calls waiting for this message's turn to finish. */
  readonly asks?: ReadonlyArray<string>;
  /** The ask chain it belongs to (absent: the user's or a cron's, which starts a new one). */
  readonly chain?: AskChain;
  /** Only the user's reactions: the bot may well have nothing to say. */
  readonly reaction?: boolean;
  /** Reactions a running turn couldn't take any more. */
  notes?: ReadonlyArray<string>;
}

/** How long a reaction can be changed or taken back before the bot hears of it. */
const REACTION_DELAY_MS = 1200;

/** What a cron run tells the bot besides its instruction: speak up only with news. */
const cronNote = (name: string) =>
  `(This is a scheduled run of your cron "${name}". The user only sees your reply when it's worth their attention. If there's nothing new or noteworthy, reply with exactly ${CRON_SILENT} and nothing else, even if the instruction says to report that nothing happened. Otherwise reply as usual.)`;
export type SecretOutcome =
  | { readonly status: "provided"; readonly files: Readonly<Record<string, string>> }
  | { readonly status: "cancelled" | "expired" };

/** What vault_use hands a bot: who and where in clear, values only as file paths. */
export interface VaultUse {
  readonly kind: "login" | "secret";
  readonly name: string;
  readonly url: string;
  readonly username: string;
  /** Field → file path: `password` (logins) or the secret's name, plus `notes` when it has some. */
  readonly files: Readonly<Record<string, string>>;
}

interface SecretWait {
  readonly threadId: string;
  readonly fields: ReadonlyArray<SecretField>;
  readonly resolve: (outcome: SecretOutcome) => void;
}

/** Most crons per bot. */
const MAX_CRONS = 50;
const HOST_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** A cron's next run after `after`, or null if its schedule no longer parses. */
const nextRunFor = (cron: Pick<Cron, "schedule" | "timezone">, after: number): number | null => {
  try {
    return nextRun(parseCron(cron.schedule), after, cron.timezone);
  } catch {
    return null;
  }
};

const preview = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 140);

/**
 * What the agent reads for a message with citations: each quoted bit (as a Markdown quote) with
 * the user's comment under it, then the message itself.
 */
export const withCitations = (text: string, citations: ReadonlyArray<Citation>): string => {
  if (citations.length === 0) return text;
  const reply = citations.find((c) => c.whole);
  if (reply) {
    const rest = citations.filter((c) => c !== reply);
    const start = reply.text.trim().split("\n").join("\n> ");
    return `In reply to your message that starts:\n\n> ${start}\n\n${withCitations(text, rest)}`;
  }
  const quoted = citations.map((c) => {
    const quote = c.text
      .trim()
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    return c.comment.trim() ? `${quote}\n\n${c.comment.trim()}` : quote;
  });
  const intro =
    citations.length === 1
      ? "About this part of your earlier reply:"
      : "About these parts of your earlier replies:";
  return [intro, ...quoted, ...(text.trim() ? [text] : [])].join("\n\n");
};

export const make = Effect.gen(function* () {
  const store = yield* Store;
  const attachments = yield* Attachments;
  const registry = yield* ProviderRegistry;
  const push = yield* Push;
  const vault = yield* Vault;
  const context = yield* Effect.context<never>();
  const runSyncUnsafe = Effect.runSyncWith(context);
  /** Adapter callbacks arrive from plain Node callbacks; a failure there must never crash the gateway. */
  const runSync = (effect: Effect.Effect<unknown>) => {
    try {
      runSyncUnsafe(effect);
    } catch (error) {
      runSyncUnsafe(Effect.logWarning("adapter callback failed", error));
    }
  };
  const turns = yield* FiberSet.make<void, never>();

  const activityHub = yield* PubSub.unbounded<ActivityEvent>();
  const threadHubs = new Map<string, PubSub.PubSub<ThreadEventEnvelope>>();
  const lastSeq = new Map<string, number>();
  const sessions = new Map<string, LiveSession>();
  const busy = new Set<string>();
  /** The bot each running turn belongs to, by thread: a bot can be in several (group chats). */
  const turnBots = new Map<string, string>();
  /** Group chats; set below, once what they need exists. */
  let rooms: Rooms;
  /** Messages sent while a turn runs; they go out together as the next turn. */
  const queued = new Map<string, Array<Pending>>();
  const approvals = new Map<string, PendingApproval>();
  /**
   * Cron runs waiting for their turn to finish, per thread. `started` once the turn carrying the
   * cron's message has begun (a message queued behind another turn waits for that one first).
   */
  const cronRuns = new Map<string, Array<{ runId: string; started: boolean; name: string }>>();
  /** Threads whose running turn is a cron run: quiet unless it ends with something to report. */
  const quietTurns = new Set<string>();
  /**
   * Threads whose running turn is about a reaction, with the text streamed so far of replies that may
   * still turn out to be the silent one (null once one isn't): that stays out of the chat.
   */
  const reactionTurns = new Map<string, Map<string, string | null>>();
  /** The event as the chat gets it, or null when there's nothing in it for the user. */
  const unlessSilent = (threadId: string, event: ThreadEvent): ThreadEvent | null => {
    const replies = reactionTurns.get(threadId);
    if (!replies) return event;
    if (event._tag === "AssistantDelta") {
      const before = replies.get(event.itemId);
      if (before === null) return event;
      const text = (before ?? "") + event.text;
      const silent = mayBeSilent(text);
      replies.set(event.itemId, silent ? text : null);
      return silent ? null : { ...event, text };
    }
    if (event._tag !== "AssistantMessage") return event;
    const text = withoutSilence(event.text);
    return text ? { ...event, text } : null;
  };
  /** The latest reply text in each thread's current turn (a cron run's summary). */
  const turnReply = new Map<string, string>();
  /** Secret cards waiting for an answer, by request id. */
  const secretWaits = new Map<string, SecretWait>();
  /** Provided secrets per thread, kept until the turn ends: masked in anything recorded. */
  const liveSecrets = new Map<string, Array<{ requestId: string; values: string[] }>>();
  const waitingOn = (threadId: string) =>
    [...approvals.values()].some((a) => a.threadId === threadId) ||
    [...secretWaits.values()].some((w) => w.threadId === threadId);
  const forgetSecrets = (threadId: string) => {
    for (const { requestId } of liveSecrets.get(threadId) ?? []) removeSecretFiles(requestId);
    liveSecrets.delete(threadId);
  };
  /** Vault items a chat may use until its session ends ("Allow for session"), by thread. */
  const vaultAllowed = new Map<string, Set<string>>();
  /**
   * Never let a provided value into the log, even if a command prints it: what this turn was
   * given, and any long value saved in the vault.
   */
  const masked = (threadId: string, event: ThreadEvent): ThreadEvent => {
    const values = [
      ...(liveSecrets.get(threadId) ?? []).flatMap((s) => s.values),
      ...vault.maskValues(),
    ];
    if (!values.length) return event;
    const m = (t: string) => maskSecrets(t, values);
    switch (event._tag) {
      case "AssistantDelta":
      case "AssistantMessage":
      case "Reasoning":
      case "Notice":
        return { ...event, text: m(event.text) };
      case "ToolCall":
        return {
          ...event,
          input: m(event.input),
          output: event.output === null ? null : m(event.output),
        };
      case "ApprovalRequested":
        return { ...event, detail: m(event.detail) };
      default:
        return event;
    }
  };
  /** The ask chain each running turn belongs to (botAsk.ts). */
  const turnChains = new Map<string, AskChain>();
  /** Each running turn's answer so far, for the asks waiting on it. */
  const turnReplies = new Map<string, TurnReply>();
  /** How each thread's latest turn ended. */
  const turnOutcomes = new Map<string, TurnOutcome>();
  /** ask_bot calls waiting for an answer, by ask id. */
  const askWaits = new Map<string, (result: TurnOutcome & { reply: string }) => void>();
  /** Which chat waits on which while an ask is out (asking thread → asked thread), by ask id. */
  const asksOut = new Map<string, { readonly from: string; readonly to: string }>();
  const settleAsks = (
    ids: ReadonlyArray<string> | undefined,
    result: TurnOutcome & { reply: string },
  ) => {
    for (const id of ids ?? []) {
      askWaits.get(id)?.(result);
      askWaits.delete(id);
    }
  };
  /** Streamed-but-unfinished assistant text per thread, replayed to clients that join mid-turn. */
  const partials = new Map<string, Map<string, string>>();

  const hubFor = (threadId: string) =>
    Effect.gen(function* () {
      const existing = threadHubs.get(threadId);
      if (existing) return existing;
      const hub = yield* PubSub.unbounded<ThreadEventEnvelope>();
      threadHubs.set(threadId, hub);
      return hub;
    });

  const publishThread = (thread: Thread | undefined) =>
    // A group's seats stay out of the roster; the group has its own feed.
    thread && !rooms.seatOf(thread.id)
      ? PubSub.publish(activityHub, { _tag: "ThreadUpserted", thread })
      : Effect.void;

  const setStatus = (threadId: string, status: ThreadStatus) =>
    store.patchThread(threadId, { status }).pipe(Effect.flatMap(publishThread));

  /** Persist (unless ephemeral), fan out, and derive thread status/preview. */
  const record = (threadId: string, raw: ThreadEvent): Effect.Effect<void> =>
    Effect.gen(function* () {
      const heard = unlessSilent(threadId, raw);
      if (!heard) return;
      const event = masked(threadId, heard);
      // A quiet cron run's events don't count as unread (cards that need the user always do).
      const visible =
        event._tag === "ApprovalRequested" || event._tag === "SecretRequested"
          ? true
          : event._tag !== "Reacted" &&
            !(quietTurns.has(threadId) || (event._tag === "UserMessage" && event.cron));
      const hub = yield* hubFor(threadId);
      let envelope: ThreadEventEnvelope;
      if (event._tag === "AssistantDelta") {
        const items = partials.get(threadId) ?? new Map<string, string>();
        items.set(event.itemId, (items.get(event.itemId) ?? "") + event.text);
        partials.set(threadId, items);
        envelope = {
          threadId,
          seq: lastSeq.get(threadId) ?? 0,
          at: Date.now(),
          ephemeral: true,
          event,
        };
      } else {
        envelope = yield* store.appendEvent(threadId, event, visible);
        lastSeq.set(threadId, envelope.seq);
        if (event._tag === "AssistantMessage") partials.get(threadId)?.delete(event.itemId);
        if (event._tag === "TurnFinished") partials.delete(threadId);
      }
      yield* PubSub.publish(hub, envelope);
      const seat = rooms.seatOf(threadId);
      if (seat) yield* rooms.seatEvent(seat, event);

      // What an ask waiting on this turn gets back.
      if (event._tag === "AssistantMessage")
        turnReplies.get(threadId)?.message(event.itemId, event.text);
      else if (event._tag === "ToolCall") turnReplies.get(threadId)?.tool(event.itemId);
      else if (event._tag === "TurnFinished")
        turnOutcomes.set(threadId, { status: event.status, error: event.error });

      switch (event._tag) {
        case "TurnStarted":
          turnReply.delete(threadId);
          for (const r of cronRuns.get(threadId) ?? []) r.started = true;
          return yield* setStatus(threadId, "running");
        case "ApprovalRequested":
          return yield* setStatus(threadId, "waiting");
        case "ApprovalResolved":
        case "SecretResolved":
          return yield* setStatus(threadId, waitingOn(threadId) ? "waiting" : "running");
        case "SecretRequested":
          return yield* setStatus(threadId, "waiting");
        case "TurnFinished": {
          // A turn's secrets end with it: open cards close, files go.
          for (const [id, w] of secretWaits) {
            if (w.threadId !== threadId) continue;
            secretWaits.delete(id);
            w.resolve({ status: "cancelled" });
            yield* record(threadId, { _tag: "SecretResolved", requestId: id, status: "cancelled" });
          }
          forgetSecrets(threadId);
          // Cron runs carried by this turn are done.
          const runs = cronRuns.get(threadId) ?? [];
          const finished = runs.filter((r) => r.started);
          cronRuns.set(
            threadId,
            runs.filter((r) => !r.started),
          );
          const reply = (turnReply.get(threadId) ?? "").trim();
          const silent = event.status === "completed" && (!reply || reply === CRON_SILENT);
          for (const r of finished)
            yield* store.finishCronRun(
              r.runId,
              event.status === "completed" ? "done" : "failed",
              event.status === "completed"
                ? silent
                  ? "Nothing to report."
                  : preview(reply)
                : event.status === "interrupted"
                  ? "Stopped."
                  : (event.error ?? "Failed."),
            );
          // A quiet cron run with news (or a failure) surfaces after all: unread, preview, and a
          // push to paired phones (which reaches them locked or with the app closed).
          if (quietTurns.delete(threadId) && !silent) {
            yield* store.markVisible(threadId);
            if (reply) yield* store.patchThread(threadId, { lastMessagePreview: preview(reply) });
            yield* pushCronNews(threadId, finished, event.status, reply, event.error ?? null);
          }
          // The bot's turn is over: it lets go of My desktop (docs/bot-desktops.md).
          // Unless it's still working in another chat.
          const ended = yield* store.getThread(threadId);
          if (ended && ![...turnBots].some(([id, bot]) => id !== threadId && bot === ended.botId))
            releaseBot(ended.botId);
          // The chat's line in the list is red then: it says why, not what the bot said last.
          if (event.status === "failed" && event.error)
            yield* store.patchThread(threadId, { lastMessagePreview: preview(event.error) });
          return yield* setStatus(threadId, event.status === "failed" ? "error" : "idle");
        }
        case "AssistantMessage":
          turnReply.set(threadId, event.text);
          if (quietTurns.has(threadId)) return; // set at the end, if it's news
          return yield* store
            .patchThread(threadId, { lastMessagePreview: preview(event.text) })
            .pipe(Effect.flatMap(publishThread));
        case "UserMessage": {
          if (event.cron) return; // a cron's instruction isn't something the user said
          const files = event.attachments ?? [];
          const text =
            event.text.trim() ||
            (files.length === 1
              ? `${files[0]!.kind === "image" ? "Image" : "File"}: ${files[0]!.name}`
              : `${files.length} attachments`);
          const label = event.fromBot ? `${event.fromBot.name}: ${text}` : text;
          return yield* store
            .patchThread(threadId, { lastMessagePreview: preview(label) })
            .pipe(Effect.flatMap(publishThread));
        }
        default:
          return;
      }
    });

  /** Tell paired phones about a cron run worth their attention. Doesn't wait for Apple. */
  const pushCronNews = (
    threadId: string,
    runs: ReadonlyArray<{ name: string }>,
    status: string,
    reply: string,
    error: string | null,
  ) =>
    Effect.gen(function* () {
      if (!push.status.configured) return;
      const thread = yield* store.getThread(threadId);
      if (!thread) return;
      const bot = yield* store.getBot(thread.botId);
      const names = [...new Set(runs.map((r) => r.name))];
      const body =
        status === "completed"
          ? plainText(reply) || "New update."
          : status === "interrupted"
            ? "The cron run was stopped."
            : plainText(`The cron run failed: ${error ?? "unknown error"}`);
      yield* Effect.forkDetach(
        push.notify({
          botId: thread.botId,
          threadId,
          title: bot?.name ?? "Open Bot",
          ...(names.length ? { subtitle: `Cron · ${names.join(", ")}` } : {}),
          body,
          collapseId: `${threadId}:${thread.lastVisibleSeq}`,
        }),
      );
    });

  const denyPending = (threadId: string) =>
    Effect.sync(() => {
      for (const [id, a] of approvals) {
        if (a.threadId !== threadId) continue;
        a.resolve("deny");
        approvals.delete(id);
      }
    });

  const getThread = (threadId: string) =>
    store
      .getThread(threadId)
      .pipe(
        Effect.flatMap((t) =>
          t
            ? Effect.succeed(t)
            : Effect.fail(new NotFoundError({ entity: "thread", id: threadId })),
        ),
      );
  const getBot = (botId: string) =>
    store
      .getBot(botId)
      .pipe(
        Effect.flatMap((b) =>
          b ? Effect.succeed(b) : Effect.fail(new NotFoundError({ entity: "bot", id: botId })),
        ),
      );

  const getCron = (cronId: string) =>
    store
      .getCron(cronId)
      .pipe(
        Effect.flatMap((c) =>
          c ? Effect.succeed(c) : Effect.fail(new NotFoundError({ entity: "cron", id: cronId })),
        ),
      );

  const createBot = (input: BotInput) =>
    Effect.gen(function* () {
      // Two bots that look the same can't be told apart. Whoever makes one (the app, a bot, a
      // script) gets another look for it; it can still be changed by hand afterwards.
      const taken = (yield* store.listBots).map((b) => b.avatar);
      const avatar = taken.some((a) => sameAvatar(a, input.avatar))
        ? unusedAvatar(taken, input.avatar)
        : input.avatar;
      const bot = yield* store.createBot({ ...input, avatar });
      yield* PubSub.publish(activityHub, { _tag: "BotUpserted", bot });
      return bot;
    });

  const closeSession = (threadId: string) =>
    Effect.gen(function* () {
      const live = sessions.get(threadId);
      sessions.delete(threadId);
      live?.dispose();
      vaultAllowed.delete(threadId);
      yield* denyPending(threadId);
      if (live) yield* Effect.promise(() => live.session.close().catch(() => undefined));
    });

  /**
   * Shows an approval card in a chat (unless a permission rule answers first) and resolves with
   * the answer. Aborting `signal` denies it. `useRules: false` always asks (the vault has its own
   * per-item switch; a broad rule like `git *` must not hand out a GITHUB_TOKEN).
   */
  const askApproval = (
    threadId: string,
    { asks, ...request }: ApprovalRequest,
    signal: AbortSignal,
    useRules = true,
  ): Promise<ApprovalDecision> =>
    new Promise<ApprovalDecision>((resolve) => {
      const requestId = NodeCrypto.randomUUID();
      let settled = false;
      const settle = (decision: ApprovalDecision) => {
        if (settled) return;
        settled = true;
        approvals.delete(requestId);
        runSync(record(threadId, { _tag: "ApprovalResolved", requestId, decision }));
        resolve(decision);
      };
      // Settings → Permissions: a matching rule answers before anyone is asked.
      let rules: GatewaySettings["rules"] = [];
      try {
        if (useRules) rules = runSyncUnsafe(store.getSettings).rules ?? [];
      } catch {
        rules = [];
      }
      const rule = matchRule(rules, { ...request, asks });
      const offered = suggestRules(asks, rules);
      runSync(
        record(threadId, {
          _tag: "ApprovalRequested",
          requestId,
          ...request,
          ...(offered.length ? { rules: offered } : {}),
        }),
      );
      if (rule) {
        settled = true;
        const decision = rule.action === "allow" ? "allow" : "deny";
        runSync(
          record(threadId, {
            _tag: "ApprovalResolved",
            requestId,
            decision,
            rule: rule.pattern,
          }),
        );
        return resolve(decision);
      }
      approvals.set(requestId, { threadId: threadId, resolve: settle });
      signal.addEventListener("abort", () => settle("deny"), { once: true });
    });

  /** An approval card for a tool call of the bot's. It goes when the bot gives the call up. */
  const askInTurn = (threadId: string, request: Omit<ApprovalRequest, "asks">) =>
    Effect.suspend(() => {
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), WAIT_MS);
      return Effect.promise(() =>
        askApproval(threadId, { ...request, asks: null }, timeout.signal, false),
      ).pipe(
        Effect.onInterrupt(() => Effect.sync(() => timeout.abort())),
        Effect.ensuring(Effect.sync(() => clearTimeout(timer))),
      );
    });

  const makeHooks = (
    thread: Thread,
    provider: ProviderKind,
  ): { hooks: AgentHooks; dispose: () => void } => {
    let disposed = false;
    const hooks: AgentHooks = {
      emit: (event) => {
        if (!disposed) runSync(record(thread.id, event));
      },
      setProviderSessionId: (id) => {
        if (!disposed)
          runSync(
            store
              .saveAgentSession(thread.id, provider, id)
              .pipe(
                Effect.andThen(store.patchThread(thread.id, { providerSessionId: id })),
                Effect.flatMap(publishThread),
              ),
          );
      },
      onExit: (error) => {
        if (disposed) return;
        disposed = true;
        sessions.delete(thread.id);
        // Only news mid-turn. Between turns the process just being gone (a gateway restart stops
        // them all, systemd sends SIGTERM → "exited with code 143") costs nothing: the next
        // message resumes the session. A turn the adapter already failed is idle/error by now.
        if (error)
          runSync(
            store
              .getThread(thread.id)
              .pipe(
                Effect.flatMap((t) =>
                  t?.status === "running" || t?.status === "waiting"
                    ? record(thread.id, { _tag: "Notice", level: "error", text: error })
                    : Effect.void,
                ),
              ),
          );
      },
      requestApproval: (request, signal) =>
        disposed ? Promise.resolve("deny") : askApproval(thread.id, request, signal),
    };
    return { hooks, dispose: () => void (disposed = true) };
  };

  const ensureSession = (thread: Thread, bot: Bot) =>
    Effect.gen(function* () {
      const apps = (yield* store.listApps).filter((app) => appAppliesTo(app, bot.id));
      const stamp = appsStamp(apps);
      const seat = rooms.seatOf(thread.id);
      const group = seat ? yield* rooms.preamble(seat, bot) : "";
      const live = sessions.get(thread.id);
      if (
        live &&
        live.botUpdatedAt === bot.updatedAt &&
        live.appsStamp === stamp &&
        live.group === group
      )
        return { session: live.session, missed: null };
      // Bot settings, its apps or its group changed: restart, resuming the provider session.
      if (live) yield* closeSession(thread.id);
      const memoryPreamble = [yield* store.memoryPreamble(bot.id), group || NAMING_TEAMMATES].join(
        "\n\n",
      );
      const known = yield* store.agentSession(thread.id, bot.provider);
      const { hooks, dispose } = makeHooks(thread, bot.provider);
      const session = yield* Effect.tryPromise({
        try: () =>
          registry.adapter(bot.provider).start({
            bot,
            threadId: thread.id,
            resumeSessionId: known?.sessionId ?? null,
            hooks,
            memoryPreamble,
            apps,
          }),
        catch: (e) =>
          new GatewayError({
            message: `Couldn't start ${bot.provider}: ${(e as Error).message ?? e}`,
          }),
      }).pipe(Effect.tapError(() => Effect.sync(dispose)));
      sessions.set(thread.id, {
        session,
        botUpdatedAt: bot.updatedAt,
        appsStamp: stamp,
        group,
        dispose,
      });
      const since = session.resumed ? (known?.seenSeq ?? 0) : 0;
      return { session, missed: { since, joining: !session.resumed } };
    });

  /**
   * What the user's reactions come to that the bot hasn't heard of, as "reacted 👍 on your message …".
   * Asking counts as telling it, so each is told once.
   */
  const takeReactions = (threadId: string) =>
    Effect.gen(function* () {
      const untold = yield* store.untoldReactions(threadId);
      const latest = untold.at(-1);
      if (!latest) return [];
      yield* store.markReactionsTold(threadId, latest.seq);
      const notes: string[] = [];
      for (const { itemId, emoji } of reactionsIn(untold.map((e) => e.event))) {
        const message = yield* store.messageOf(threadId, itemId);
        if (message) notes.push(reactionNote(emoji, message.text));
      }
      return notes;
    });

  /** The user reacted: the bot hears of it now, in the turn it's in or in one of its own. */
  const deliverReactions = (threadId: string) =>
    Effect.gen(function* () {
      const thread = yield* store.getThread(threadId);
      if (!thread) return;
      const message: Pending = { itemIds: [], text: "", files: [], reaction: true };
      if (!busy.has(threadId)) {
        busy.add(threadId);
        return yield* FiberSet.run(turns, drive(threadId, message));
      }
      const steer = sessions.get(threadId)?.session.steer;
      if (steer && (yield* store.getSettings).midTurn === "steer") {
        const notes = yield* takeReactions(threadId);
        if (!notes.length) return;
        const text = `(While you were at it, the user ${notes.join("; and ")}.) ${REACTION_MEANS} Then carry on; it needs no answer of its own.`;
        const heard = yield* Effect.tryPromise(() => steer(text, [])).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        if (heard) return;
        // Too late for this turn, so the next one has it.
        message.notes = notes;
      }
      queued.set(threadId, [...(queued.get(threadId) ?? []), message]);
    });

  /** The newest reaction in each chat, by token: it's told once nothing newer came for a moment. */
  const reactionWaits = new Map<string, { token: symbol; itemIds: Set<string> }>();
  const heedReaction = (threadId: string, itemId: string) =>
    Effect.gen(function* () {
      const token = Symbol();
      const itemIds = reactionWaits.get(threadId)?.itemIds ?? new Set<string>();
      itemIds.add(itemId);
      reactionWaits.set(threadId, { token, itemIds });
      yield* FiberSet.run(
        turns,
        Effect.gen(function* () {
          yield* Effect.sleep(REACTION_DELAY_MS);
          if (reactionWaits.get(threadId)?.token !== token) return;
          reactionWaits.delete(threadId);
          if (rooms.isGroup(threadId)) yield* rooms.hearReactions(threadId, [...itemIds]);
          else yield* deliverReactions(threadId);
        }),
      );
    });

  const runTurn = (thread: Thread, bot: Bot, message: Pending) =>
    Effect.gen(function* () {
      const notes = [...(message.notes ?? []), ...(yield* takeReactions(thread.id))];
      // Taken back in time, or told with a message meanwhile.
      if (message.reaction && !notes.length) return;
      const { session, missed } = yield* ensureSession(thread, bot);
      let text = message.text;
      if (missed) {
        // Another agent had this chat meanwhile, or all along: say what was said.
        const events = (yield* store.eventsAfter(thread.id, missed.since)).map((e) => e.event);
        const before = events.filter(
          (e) => !(e._tag === "UserMessage" && message.itemIds.includes(e.itemId)),
        );
        const told = catchUp(before, missed.joining, withCitations);
        if (told) text = `${told}\n\n${text}`;
      }
      if (notes.length)
        text = message.reaction
          ? [text, reactionTurn(notes)].filter(Boolean).join("\n\n")
          : `(Since your last turn, the user ${notes.join("; and ")}.)\n\n${text}`;
      yield* Effect.tryPromise({
        try: () => session.sendTurn(text, message.files),
        catch: (e) => new GatewayError({ message: (e as Error).message ?? String(e) }),
      });
      yield* store.markAgentSeen(thread.id, bot.provider);
    }).pipe(
      Effect.catch((error: GatewayError) =>
        Effect.gen(function* () {
          turnOutcomes.set(thread.id, { status: "failed", error: error.message });
          yield* record(thread.id, { _tag: "Notice", level: "error", text: error.message });
          yield* setStatus(thread.id, "error");
        }),
      ),
      Effect.withSpan("Orchestrator.runTurn", {
        attributes: { threadId: thread.id, provider: bot.provider },
      }),
    );

  /** Runs a turn, then any messages queued meanwhile (re-reading the bot each time). */
  const drive = (threadId: string, first: Pending) => {
    let message: Pending | undefined = first;
    return Effect.gen(function* () {
      while (message !== undefined) {
        const thread = yield* store.getThread(threadId);
        const bot = thread ? yield* store.getBot(thread.botId) : undefined;
        if (!thread || !bot) break;
        if (message.reaction) reactionTurns.set(threadId, new Map());
        else reactionTurns.delete(threadId);
        if (message.cron) quietTurns.add(threadId);
        else quietTurns.delete(threadId);
        turnBots.set(threadId, bot.id);
        turnChains.set(threadId, message.chain ?? chainOf([], NodeCrypto.randomUUID));
        const reply = new TurnReply();
        turnReplies.set(threadId, reply);
        turnOutcomes.delete(threadId);
        yield* runTurn(thread, bot, message);
        // Asks this turn carried get its answer.
        settleAsks(message.asks, {
          ...(turnOutcomes.get(threadId) ?? { status: "failed", error: "The turn didn't finish." }),
          reply: reply.text,
        });
        const next = queued.get(threadId)?.splice(0) ?? [];
        message =
          next.length > 0
            ? {
                itemIds: next.flatMap((m) => m.itemIds),
                text: next
                  .map((m) => m.text)
                  .filter(Boolean)
                  .join("\n\n"),
                files: next.flatMap((m) => m.files),
                // Quiet only if it's all cron runs; anything the user sent makes it a normal turn.
                cron: next.every((m) => m.cron),
                reaction: next.every((m) => m.reaction),
                notes: next.flatMap((m) => m.notes ?? []),
                asks: next.flatMap((m) => m.asks ?? []),
                ...(next.some((m) => m.chain)
                  ? {
                      chain: chainOf(
                        next.map((m) => m.chain),
                        NodeCrypto.randomUUID,
                      ),
                    }
                  : {}),
              }
            : undefined;
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          busy.delete(threadId);
          turnBots.delete(threadId);
          // Asks that never got a turn (the chat or bot went) aren't left waiting.
          const dropped = [message, ...(queued.get(threadId) ?? [])].flatMap((m) => m?.asks ?? []);
          settleAsks(dropped, {
            status: "failed",
            error: "The chat closed before it answered.",
            reply: "",
          });
          queued.delete(threadId);
          reactionTurns.delete(threadId);
          turnChains.delete(threadId);
          turnReplies.delete(threadId);
        }),
      ),
    );
  };

  /** Checks a message of the user's before it goes anywhere. */
  const checkMessage = (
    text: string,
    uploads: ReadonlyArray<AttachmentUpload>,
    citations: ReadonlyArray<Citation>,
  ) =>
    Effect.gen(function* () {
      if (!text.trim() && uploads.length === 0 && citations.length === 0)
        return yield* new GatewayError({ message: "Message is empty" });
      if (citations.length > MAX_CITATIONS)
        return yield* new GatewayError({ message: `Cite up to ${MAX_CITATIONS} bits at once.` });
      if (citations.some((c) => c.text.length > MAX_CITATION_CHARS || !c.text.trim()))
        return yield* new GatewayError({ message: "A cited selection is empty or too long." });
    });

  /** The chat a bot's tool call came from: the one it names, else the bot's latest busy one. */
  const turnThread = (botId: string, threadId: string | null) =>
    Effect.gen(function* () {
      const mine = (yield* store.listAllThreads)
        .filter((t) => t.botId === botId && busy.has(t.id))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      return mine.find((t) => t.id === threadId) ?? mine[0];
    });

  /**
   * A message into a chat: the user's (`threads.send`), a cron's, or another bot's question
   * (`ask`). Starts a turn, or while one runs steers it into that turn or queues it for the next.
   */
  const deliver = (
    threadId: string,
    text: string,
    uploads: ReadonlyArray<AttachmentUpload>,
    citations: ReadonlyArray<Citation>,
    {
      id = NodeCrypto.randomUUID(),
      cron,
      ask,
    }: {
      readonly id?: string;
      readonly cron?: { readonly id: string; readonly name: string };
      readonly ask?: { readonly id: string; readonly from: BotRef; readonly chain: AskChain };
    },
  ) =>
    Effect.gen(function* () {
      const thread = yield* getThread(threadId);
      yield* getBot(thread.botId);
      yield* checkMessage(text, uploads, citations);
      const files = uploads.length > 0 ? yield* attachments.save(threadId, uploads) : [];
      const userMessage = {
        _tag: "UserMessage" as const,
        itemId: id,
        text,
        ...(files.length > 0 ? { attachments: files.map(({ path: _path, ...ref }) => ref) } : {}),
        ...(citations.length > 0 ? { citations } : {}),
        ...(cron ? { cron: { id: cron.id, name: cron.name } } : {}),
        ...(ask ? { fromBot: { id: ask.from.id, name: ask.from.name } } : {}),
      };
      const itemIds = [userMessage.itemId];
      const message: Pending = cron
        ? { itemIds, text: `${text}\n\n${cronNote(cron.name)}`, files, cron: true }
        : ask
          ? {
              itemIds,
              text: `${askNote(ask.from.name)}\n\n${text}`,
              files,
              asks: [ask.id],
              chain: ask.chain,
            }
          : { itemIds, text: withCitations(text, citations), files };
      if (busy.has(threadId)) {
        // Busy. Steer (the default): hand it to the running turn, if the agent can take it.
        const live = sessions.get(threadId);
        // A cron's run or another bot's question is its own turn (an ask waits for that turn).
        if (
          !cron &&
          !ask &&
          (yield* store.getSettings).midTurn === "steer" &&
          live?.session.steer
        ) {
          const steered = yield* Effect.tryPromise(() =>
            live.session.steer!(message.text, message.files),
          ).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          if (steered) return yield* record(threadId, { ...userMessage, steered: true });
        }
        // Queue: show the message now, send it as soon as the current turn ends.
        yield* record(threadId, userMessage);
        const q = queued.get(threadId) ?? [];
        q.push(message);
        queued.set(threadId, q);
        return;
      }
      busy.add(threadId);
      if (thread.title === DEFAULT_TITLE)
        yield* store
          .patchThread(threadId, {
            title: preview(
              text || citations[0]?.comment || files.map((f) => f.name).join(", "),
            ).slice(0, 60),
          })
          .pipe(Effect.flatMap(publishThread));
      yield* record(threadId, userMessage);
      yield* FiberSet.run(turns, drive(threadId, message));
    });

  /** Until when nothing new starts (see `pause`). */
  let pausedUntil = 0;
  const paused = () => Date.now() < pausedUntil;
  let delivering = 0;

  /** Messages on their way in, by the id their app gave them. */
  const arriving = new Map<string, Deferred.Deferred<void, GatewayError | NotFoundError>>();

  /**
   * Takes a message in once and whole, whatever becomes of the connection it came over. If that
   * drops halfway, the message still goes all the way to the bot, and the app's second try with the
   * same id gets the first one's answer.
   */
  const takeIn = (
    threadId: string,
    id: string | undefined,
    delivery: Effect.Effect<void, GatewayError | NotFoundError>,
  ) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const key = id && `${threadId} ${id}`;
        const first = key ? arriving.get(key) : undefined;
        if (first) return yield* restore(Deferred.await(first));
        if (id) {
          const here = rooms.isGroup(threadId)
            ? rooms.hasMessage(threadId, id)
            : (yield* store.messageOf(threadId, id)) !== null;
          if (here) return;
        }
        const done = yield* Deferred.make<void, GatewayError | NotFoundError>();
        if (key) arriving.set(key, done);
        delivering++;
        yield* FiberSet.run(
          turns,
          delivery.pipe(
            Effect.onExit((exit) => {
              delivering--;
              if (key) arriving.delete(key);
              return Deferred.done(done, exit);
            }),
            Effect.exit,
            Effect.asVoid,
          ),
        );
        return yield* restore(Deferred.await(done));
      }),
    );

  const interruptThread = (threadId: string) =>
    Effect.gen(function* () {
      yield* denyPending(threadId);
      // Stop means stop: queued follow-ups are dropped too.
      const droppedMessages = queued.get(threadId)?.splice(0) ?? [];
      const dropped = droppedMessages.filter((m) => !m.reaction).length;
      settleAsks(
        droppedMessages.flatMap((m) => m.asks ?? []),
        {
          status: "interrupted",
          error: "Stopped by the user before it was answered.",
          reply: "",
        },
      );
      if (dropped > 0)
        yield* record(threadId, {
          _tag: "Notice",
          level: "info",
          text: `Stopped. ${dropped === 1 ? "1 queued message wasn't" : `${dropped} queued messages weren't`} sent.`,
        });
      const live = sessions.get(threadId);
      if (live) yield* Effect.promise(() => live.session.interrupt().catch(() => undefined));
    });

  rooms = yield* makeRooms({
    store,
    attachments,
    hubFor,
    forgetHub: (id) => {
      threadHubs.delete(id);
      partials.delete(id);
      lastSeq.delete(id);
    },
    claim: (threadId) => {
      if (busy.has(threadId)) return false;
      busy.add(threadId);
      return true;
    },
    release: (threadId) => void busy.delete(threadId),
    run: (threadId, text, files, done) =>
      Effect.gen(function* () {
        const askId = NodeCrypto.randomUUID();
        const answered = new Promise<SeatResult>((resolve) => askWaits.set(askId, resolve));
        const itemId = NodeCrypto.randomUUID();
        yield* record(threadId, {
          _tag: "UserMessage",
          itemId,
          text,
          ...(files.length > 0 ? { attachments: files.map(({ path: _path, ...ref }) => ref) } : {}),
        });
        yield* FiberSet.run(
          turns,
          drive(threadId, { itemIds: [itemId], text, files, asks: [askId] }).pipe(
            Effect.andThen(Effect.promise(() => answered)),
            Effect.flatMap(done),
          ),
        );
      }),
    steer: (threadId, text, files) =>
      Effect.gen(function* () {
        const live = sessions.get(threadId);
        if (!live?.session.steer) return false;
        const steered = yield* Effect.tryPromise(() => live.session.steer!(text, files)).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        if (steered)
          yield* record(threadId, {
            _tag: "UserMessage",
            itemId: NodeCrypto.randomUUID(),
            text,
            steered: true,
          });
        return steered;
      }),
    interrupt: interruptThread,
    close: closeSession,
  });
  /** A card belongs to a chat: its own, or the group its seat is in. */
  const cardIn = (cardThread: string, threadId: string) =>
    cardThread === threadId || rooms.seatOf(cardThread)?.groupId === threadId;

  yield* Effect.addFinalizer(() =>
    Effect.forEach([...sessions.keys()], closeSession, { discard: true, concurrency: "unbounded" }),
  );

  const service = Orchestrator.of({
    activity: Stream.unwrap(
      Effect.gen(function* () {
        const sub = yield* PubSub.subscribe(activityHub);
        const bots = yield* store.listBots;
        const threads = yield* store.listThreads;
        return Stream.concat(
          Stream.make<ReadonlyArray<ActivityEvent>>({ _tag: "Snapshot", bots, threads }),
          Stream.fromSubscription(sub),
        );
      }),
    ),

    createBot,

    updateBot: (botId, input) =>
      Effect.gen(function* () {
        const bot = yield* store.updateBot(botId, input);
        if (!bot) return yield* new NotFoundError({ entity: "bot", id: botId });
        yield* PubSub.publish(activityHub, { _tag: "BotUpserted", bot });
        return bot;
      }),

    deleteBot: (botId) =>
      Effect.gen(function* () {
        yield* getBot(botId);
        yield* rooms.botLeaving(botId);
        const threadIds = yield* store.deleteBot(botId);
        yield* Effect.forEach(threadIds, closeSession, { discard: true });
        yield* Effect.forEach(threadIds, attachments.removeThread, { discard: true });
        for (const id of threadIds)
          yield* PubSub.publish(activityHub, { _tag: "ThreadDeleted", threadId: id });
        yield* PubSub.publish(activityHub, { _tag: "BotDeleted", botId });
      }),

    groups: rooms.feed,
    createGroup: rooms.create,
    updateGroup: rooms.update,
    deleteGroup: rooms.remove,
    groupTool: (botId, threadId, op, args) =>
      Effect.gen(function* () {
        const me = yield* getBot(botId);
        const bots = yield* store.listBots;
        const say = (v: unknown) => (typeof v === "string" ? v.trim() : "");
        const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
        /** Bots by name (or id), as the bot wrote them. */
        const named = (value: unknown) =>
          Effect.gen(function* () {
            const names = (Array.isArray(value) ? value : value ? [value] : []).map(say);
            const ids: string[] = [];
            for (const name of names.filter(Boolean)) {
              const bot = bots.find((b) => b.id === name) ?? bots.find((b) => same(b.name, name));
              if (!bot)
                return yield* new GatewayError({
                  message: `No bot is called "${name.slice(0, 80)}". There ${bots.length === 1 ? "is" : "are"}: ${bots.map((b) => b.name).join(", ")}.`,
                });
              ids.push(bot.id);
            }
            return ids;
          });
        const names = (ids: ReadonlyArray<string>) =>
          ids.map((id) => bots.find((b) => b.id === id)?.name ?? "a bot");
        const shown = (g: Pick<Group, "id" | "name" | "description" | "memberIds">) => ({
          id: g.id,
          name: g.name || names(g.memberIds).join(", "),
          purpose: g.description,
          bots: names(g.memberIds),
        });
        const mine = store.groups.list().filter((g) => g.memberIds.includes(botId));
        const find = Effect.gen(function* () {
          const wanted = say(args.group);
          const group =
            mine.find((g) => g.id === wanted) ?? mine.find((g) => same(shown(g).name, wanted));
          if (group) return group;
          return yield* new GatewayError({
            message: mine.length
              ? `You're in no group chat called "${wanted.slice(0, 80)}". Yours: ${mine.map((g) => shown(g).name).join("; ")}.`
              : "You're not in any group chat yet.",
          });
        });
        switch (op) {
          case "list":
            return mine.map(shown);
          case "create": {
            const others = (yield* named(args.bots)).filter((id) => id !== botId);
            if (others.length === 0)
              return yield* new GatewayError({ message: "Say which other bots to put in it." });
            const group = yield* rooms.create({
              name: say(args.name),
              description: say(args.purpose),
              avatar: null,
              memberIds: [botId, ...others],
            });
            if (say(args.message)) yield* rooms.postAs(group.id, me, say(args.message));
            return shown(group);
          }
          case "update": {
            const group = yield* find;
            const add = yield* named(args.add);
            const remove = yield* named(args.remove);
            const next = yield* rooms.update(group.id, {
              name: args.name === undefined ? group.name : say(args.name),
              description: args.purpose === undefined ? group.description : say(args.purpose),
              avatar: group.avatar,
              memberIds: [...new Set([...group.memberIds, ...add])].filter(
                (id) => !remove.includes(id),
              ),
            });
            return shown(next);
          }
          case "post": {
            const group = yield* find;
            if (threadId && rooms.seatOf(threadId)?.groupId === group.id)
              return yield* new GatewayError({
                message: "You're in that chat right now: your reply is posted there.",
              });
            yield* rooms.postAs(group.id, me, say(args.message));
            return shown(group);
          }
          default:
            return yield* new GatewayError({ message: `Unknown group chat operation ${op}.` });
        }
      }),

    createThread: (botId, title) =>
      Effect.gen(function* () {
        yield* getBot(botId);
        const thread = yield* store.createThread(botId, title?.trim() || DEFAULT_TITLE);
        yield* publishThread(thread);
        return thread;
      }),

    deleteThread: (threadId) =>
      Effect.gen(function* () {
        yield* getThread(threadId);
        yield* closeSession(threadId);
        yield* store.deleteThread(threadId);
        yield* attachments.removeThread(threadId);
        threadHubs.delete(threadId);
        partials.delete(threadId);
        yield* PubSub.publish(activityHub, { _tag: "ThreadDeleted", threadId });
      }),

    history: (threadId, beforeSeq, limit) =>
      Effect.gen(function* () {
        if (rooms.isGroup(threadId)) return yield* rooms.history(threadId, beforeSeq, limit);
        yield* getThread(threadId);
        const firstSeq = yield* store.pageStart(threadId, beforeSeq, limit);
        const events = yield* store.eventsBetween(threadId, firstSeq, beforeSeq);
        return { events, firstSeq };
      }),

    subscribe: (threadId, afterSeq, tail) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const group = rooms.isGroup(threadId);
          if (!group) yield* getThread(threadId);
          const hub = yield* hubFor(threadId);
          // Subscribe before reading history so nothing falls in the gap.
          const sub = yield* PubSub.subscribe(hub);
          const inFlight = [...(partials.get(threadId) ?? new Map<string, string>())];
          // A fresh open with `tail`: only the recent part, from the start of a turn.
          const windowed = afterSeq === 0 && tail !== undefined && tail > 0;
          const firstSeq = !windowed
            ? 1
            : group
              ? store.groups.pageStart(
                  threadId,
                  (store.groups.get(threadId)?.lastSeq ?? 0) + 1,
                  tail,
                )
              : yield* store.pageStart(threadId, (yield* store.lastSeq(threadId)) + 1, tail);
          const from = windowed ? firstSeq - 1 : afterSeq;
          const history = group
            ? store.groups.eventsAfter(threadId, from)
            : yield* store.eventsAfter(threadId, from);
          const replayedUpTo = history.at(-1)?.seq ?? afterSeq;
          const at = Date.now();
          return Stream.concat(
            Stream.fromIterable<ThreadStreamItem>([
              ...history.map((envelope) => ({ _tag: "Event" as const, envelope })),
              {
                _tag: "Synchronized",
                lastSeq: replayedUpTo,
                ...(windowed ? { firstSeq } : {}),
              },
              // Joined mid-turn: catch up on text streamed so far as one delta per item.
              ...inFlight.map(([itemId, text]) => ({
                _tag: "Event" as const,
                envelope: {
                  threadId,
                  seq: replayedUpTo,
                  at,
                  ephemeral: true,
                  event: { _tag: "AssistantDelta" as const, itemId, text },
                },
              })),
            ]),
            Stream.fromSubscription(sub).pipe(
              Stream.filter((e) => e.ephemeral || e.seq > replayedUpTo),
              Stream.map((envelope): ThreadStreamItem => ({ _tag: "Event", envelope })),
            ),
          );
        }),
      ),

    // A cron's comes from one that had already begun.
    send: (threadId, text, uploads, citations = [], from = {}) =>
      Effect.suspend(() =>
        paused() && !from.cron
          ? Effect.fail(
              new GatewayError({
                message: "The gateway is restarting for an update. Send it again in a few seconds.",
              }),
            )
          : takeIn(
              threadId,
              from.id,
              rooms.isGroup(threadId)
                ? checkMessage(text, uploads, citations).pipe(
                    Effect.andThen(rooms.send(threadId, text, uploads, citations, from.id)),
                  )
                : deliver(threadId, text, uploads, citations, from),
            ),
      ),
    pause: Effect.gen(function* () {
      pausedUntil = Date.now() + PAUSE_MS;
      for (let i = 0; i < 250 && delivering > 0; i++) yield* Effect.sleep("20 millis");
    }),
    resume: Effect.sync(() => {
      pausedUntil = 0;
    }),
    atWork: Effect.gen(function* () {
      const threads = yield* Effect.forEach([...busy], store.getThread);
      return [...new Set(threads.flatMap((t) => t?.botId ?? []))];
    }),

    listTeammates: (botId) =>
      Effect.gen(function* () {
        yield* getBot(botId);
        const threads = yield* store.listThreads;
        return (yield* store.listBots)
          .filter((b) => b.id !== botId)
          .map((b) => ({
            name: b.name,
            avatar: b.avatar,
            about: (b.instructions.trim().split("\n")[0] ?? "").trim().slice(0, 200),
            provider: b.provider,
            model: b.model,
            working: threads.some((t) => t.botId === b.id && busy.has(t.id)),
          }));
      }),

    react: (threadId, itemId, emoji) =>
      Effect.gen(function* () {
        const known = emoji === null ? null : reactionFor(emoji);
        if (emoji !== null && known === null)
          return yield* new GatewayError({ message: `React with one of ${REACTIONS.join(" ")}.` });
        if (rooms.isGroup(threadId)) {
          yield* rooms.react(threadId, itemId, known);
          return yield* heedReaction(threadId, itemId);
        }
        yield* getThread(threadId);
        const message = yield* store.messageOf(threadId, itemId);
        if (!message || message.fromUser)
          return yield* new NotFoundError({ entity: "message", id: itemId });
        yield* record(threadId, { _tag: "Reacted", itemId, emoji: known });
        yield* heedReaction(threadId, itemId);
      }),

    reactAs: (botId, threadId, emoji, words) =>
      Effect.gen(function* () {
        yield* getBot(botId);
        const known = reactionFor(emoji);
        if (known === null)
          return yield* new GatewayError({ message: `React with one of ${REACTIONS.join(" ")}.` });
        const thread = yield* turnThread(botId, threadId);
        if (!thread) return yield* new GatewayError({ message: "React during a turn." });
        const seat = rooms.seatOf(thread.id);
        const nothing = new GatewayError({
          message: words
            ? `No message of theirs has "${words.slice(0, 80)}" in it.`
            : "There's no message to react to yet.",
        });
        if (seat) {
          const text = yield* rooms.reactAs(seat, known, words);
          return text === null ? yield* nothing : text;
        }
        const message = yield* store.latestFromUser(thread.id, words);
        if (!message) return yield* nothing;
        yield* record(thread.id, {
          _tag: "Reacted",
          itemId: message.itemId,
          emoji: known,
          bot: true,
        });
        return message.text;
      }),

    createTeammate: (botId, threadId, args) =>
      Effect.gen(function* () {
        const me = yield* getBot(botId);
        const say = (v: unknown) => (typeof v === "string" ? v.trim() : "");
        const name = say(args.name);
        const instructions = say(args.instructions);
        if (!name || name.length > 40)
          return yield* new GatewayError({ message: "Give it a name of up to 40 characters." });
        if (!instructions)
          return yield* new GatewayError({ message: "Write its instructions: what it's for." });
        const bots = yield* store.listBots;
        if (bots.some((b) => b.name.trim().toLowerCase() === name.toLowerCase()))
          return yield* new GatewayError({
            message: `There's already a bot called "${name}". Pick another name, or ask that one.`,
          });
        const cwd = say(args.folder) || me.cwd;
        if (!NodeFS.statSync(cwd, { throwIfNoEntry: false })?.isDirectory())
          return yield* new GatewayError({ message: `There's no folder ${cwd}.` });
        const freedom = ["approval-required", "auto-accept-edits", "full-access"] as const;
        const runtimeMode = freedom.find((mode) => mode === args.permissions) ?? "full-access";
        if (freedom.indexOf(runtimeMode) > freedom.indexOf(me.runtimeMode)) {
          const thread = yield* turnThread(botId, threadId);
          const decision = thread
            ? yield* askInTurn(thread.id, {
                kind: "other",
                title: `Create ${name} with ${runtimeMode === "full-access" ? "full access" : "edits allowed"}`,
                detail: `${name} could then do more without asking than ${me.name} can.\n\n${instructions.slice(0, 1500)}`,
              })
            : "deny";
          if (decision === "deny")
            return yield* new GatewayError({
              message: `The user didn't allow ${name} more access than you have. Offer to create it with permissions "${me.runtimeMode}", or ask what they'd like.`,
            });
        }
        const provider = PROVIDER_KINDS.find((kind) => kind === args.agent) ?? me.provider;
        const ownDesktop = args.own_desktop === true;
        return yield* createBot({
          name,
          avatar: unusedAvatar(
            bots.map((b) => b.avatar),
            {
              shape: AVATAR_SHAPES.find((shape) => shape === args.icon),
              color: AVATAR_COLOR_NAMES.find((color) => color === args.color),
            },
          ),
          provider,
          model: null,
          cwd,
          instructions,
          runtimeMode,
          computerUse: ownDesktop,
          computerDesktop: "own",
        });
      }),

    askBot: (botId, threadId, name, text) =>
      Effect.gen(function* () {
        const asker = yield* getBot(botId);
        const question = text.trim();
        if (!question)
          return yield* new GatewayError({
            message: "Say what to ask: ask_bot({ name, message }).",
          });
        if (question.length > MAX_ASK_CHARS)
          return yield* new GatewayError({
            message: `Keep the question under ${MAX_ASK_CHARS} characters.`,
          });
        const bots = yield* store.listBots;
        const wanted = name.trim().toLowerCase();
        const target =
          bots.find((b) => b.id === name.trim()) ??
          bots.find((b) => b.name.trim().toLowerCase() === wanted);
        if (!target) {
          const others = bots.filter((b) => b.id !== botId).map((b) => b.name);
          return yield* new GatewayError({
            message: `No bot is called "${name.slice(0, 80)}". ${
              others.length ? `Your teammates: ${others.join(", ")}.` : "You have no teammates yet."
            }`,
          });
        }
        const from = yield* turnThread(botId, threadId);
        if (!from) return yield* new GatewayError({ message: "Ask another bot during a turn." });
        const me: BotRef = { id: asker.id, name: asker.name };
        const chain = turnChains.get(from.id) ?? { roots: [], askers: [] };
        const to = yield* chatOf(target.id);
        const refusal =
          askRefusal({
            asker: me,
            target: { id: target.id, name: target.name },
            chain,
            targetChain: busy.has(to.id) ? (turnChains.get(to.id) ?? null) : null,
          }) ??
          // Across chains too: a turn that's (through other asks) waiting on this one would
          // never get to the question.
          (busy.has(to.id) && waitsOn([...asksOut.values()], to.id, from.id)
            ? `${target.name} is in a turn that's waiting on you (directly or through another bot), so it couldn't get to your question. Answer it yourself.`
            : null);
        if (refusal) return yield* new GatewayError({ message: refusal });

        const askId = NodeCrypto.randomUUID();
        const answered = new Promise<TurnOutcome & { reply: string }>((resolve) =>
          askWaits.set(askId, resolve),
        );
        asksOut.set(askId, { from: from.id, to: to.id });
        const done = Effect.sync(() => {
          askWaits.delete(askId);
          asksOut.delete(askId);
        });
        const outcome = yield* deliver(to.id, question, [], [], {
          ask: { id: askId, from: me, chain: askedChain(chain, me) },
        }).pipe(
          Effect.andThen(Effect.promise(() => answered).pipe(Effect.timeoutOption(ASK_TIMEOUT_MS))),
          Effect.ensuring(done),
        );
        if (outcome._tag === "None")
          return {
            bot: target.name,
            threadId: to.id,
            status: "timeout" as const,
            reply: "",
            error: null,
          };
        return { bot: target.name, threadId: to.id, ...outcome.value };
      }),

    interrupt: (threadId) =>
      rooms.isGroup(threadId)
        ? rooms.interrupt(threadId)
        : getThread(threadId).pipe(Effect.andThen(interruptThread(threadId))),

    requestSecret: (botId, threadId, request) =>
      Effect.gen(function* () {
        yield* getBot(botId);
        const thread = yield* turnThread(botId, threadId);
        if (!thread) return yield* new GatewayError({ message: "Ask for a secret during a turn." });
        const fields = request.fields.length
          ? request.fields
          : [{ name: "value", label: request.label }];
        const requestId = NodeCrypto.randomUUID();
        const answered = new Promise<SecretOutcome>((resolve) => {
          secretWaits.set(requestId, { threadId: thread.id, fields, resolve });
        });
        yield* record(thread.id, {
          _tag: "SecretRequested",
          requestId,
          label: request.label,
          reason: request.reason,
          fields,
        });
        const outcome = yield* Effect.promise(() => answered).pipe(Effect.timeoutOption(WAIT_MS));
        if (outcome._tag === "Some") return outcome.value;
        secretWaits.delete(requestId);
        yield* record(thread.id, { _tag: "SecretResolved", requestId, status: "expired" });
        return { status: "expired" } as const;
      }),

    useVault: (botId, threadId, query) =>
      Effect.gen(function* () {
        yield* getBot(botId);
        const thread = yield* turnThread(botId, threadId);
        if (!thread) return yield* new GatewayError({ message: "Use the vault during a turn." });
        const item = yield* vault.find(query);
        if (!item) {
          const names = (yield* vault.list).map((i) => i.name);
          return yield* new GatewayError({
            message: `Nothing in the vault is called "${query.slice(0, 80)}". ${
              names.length
                ? `Saved: ${names.join(", ")}.`
                : "The vault is empty: ask the user to add it (Settings → Vault), or use request_secret."
            }`,
          });
        }
        if (!item.autoUse && !vaultAllowed.get(thread.id)?.has(item.id)) {
          const decision = yield* askInTurn(thread.id, {
            kind: "other",
            title: `${VAULT_APPROVAL_TITLE}${item.name}`,
            detail: [item.name, item.kind, item.username, item.url].filter(Boolean).join(" · "),
          });
          if (decision === "deny")
            return yield* new GatewayError({
              message: `The user didn't allow using ${item.name}. Carry on without it, or explain what you couldn't do.`,
            });
          if (decision === "allow-session") {
            const allowed = vaultAllowed.get(thread.id) ?? new Set<string>();
            allowed.add(item.id);
            vaultAllowed.set(thread.id, allowed);
          }
        }
        const values: Record<string, string> =
          item.kind === "login" ? { password: item.secret } : { [item.name]: item.secret };
        if (item.notes) values.notes = item.notes;
        const requestId = NodeCrypto.randomUUID();
        const files = yield* Effect.try({
          try: () => writeSecretFiles(requestId, values),
          catch: (e) =>
            new GatewayError({
              message: `Couldn't write the vault item's file: ${(e as NodeJS.ErrnoException)?.code ?? "error"}`,
            }),
        });
        const live = liveSecrets.get(thread.id) ?? [];
        live.push({ requestId, values: Object.values(values) });
        liveSecrets.set(thread.id, live);
        setTimeout(() => removeSecretFiles(requestId), FILE_TTL_MS).unref();
        yield* vault.markUsed(item.id);
        return {
          kind: item.kind,
          name: item.name,
          url: item.url,
          username: item.username,
          files,
        };
      }),

    provideSecret: (chatId, requestId, values) =>
      Effect.gen(function* () {
        const wait = secretWaits.get(requestId);
        if (!wait || !cardIn(wait.threadId, chatId))
          return yield* new NotFoundError({ entity: "secret request", id: requestId });
        const threadId = wait.threadId;
        if (values === null) {
          secretWaits.delete(requestId);
          wait.resolve({ status: "cancelled" });
          return yield* record(threadId, {
            _tag: "SecretResolved",
            requestId,
            status: "cancelled",
          });
        }
        const chosen: Record<string, string> = {};
        for (const f of wait.fields) {
          const v = values[f.name];
          if (!v) return yield* new GatewayError({ message: `Fill in ${f.label}.` });
          chosen[f.name] = v;
        }
        const files = yield* Effect.try({
          try: () => writeSecretFiles(requestId, chosen),
          catch: (e) => new GatewayError({ message: `Couldn't save the secret: ${String(e)}` }),
        });
        secretWaits.delete(requestId);
        const live = liveSecrets.get(threadId) ?? [];
        live.push({ requestId, values: Object.values(chosen) });
        liveSecrets.set(threadId, live);
        // Even if the turn never ends, the files don't outlive their use.
        setTimeout(() => removeSecretFiles(requestId), FILE_TTL_MS).unref();
        wait.resolve({ status: "provided", files });
        yield* record(threadId, { _tag: "SecretResolved", requestId, status: "provided" });
      }),

    respondApproval: (threadId, requestId, decision) =>
      Effect.gen(function* () {
        const pending = approvals.get(requestId);
        if (!pending || !cardIn(pending.threadId, threadId))
          return yield* new NotFoundError({ entity: "approval", id: requestId });
        pending.resolve(decision);
      }),

    listCrons: (botId) =>
      Effect.gen(function* () {
        yield* getBot(botId);
        const crons = yield* store.listCrons(botId);
        return yield* Effect.forEach(crons, (c) =>
          store.listCronRuns(c.id).pipe(Effect.map((runs) => ({ ...c, runs }))),
        );
      }),

    setCronActive: (cronId, active) =>
      Effect.gen(function* () {
        const cron = yield* getCron(cronId);
        yield* store.updateCron(cronId, {
          active,
          nextRunAt: active ? nextRunFor(cron, Date.now()) : null,
        });
      }),

    testCron: (cronId) =>
      Effect.gen(function* () {
        yield* runCron(yield* getCron(cronId), "test");
      }),

    deleteCron: (cronId) =>
      Effect.gen(function* () {
        yield* getCron(cronId);
        yield* store.deleteCron(cronId);
      }),

    cronTool: (botId, op, args) =>
      Effect.gen(function* () {
        yield* getBot(botId);
        const owned = (id: unknown) =>
          Effect.gen(function* () {
            const cron = yield* store.getCron(String(id ?? ""));
            if (!cron || cron.botId !== botId)
              return yield* new GatewayError({
                message: `You have no cron with id ${String(id)}.`,
              });
            return cron;
          });
        const text = (v: unknown, what: string, max: number) =>
          Effect.gen(function* () {
            const t = String(v ?? "").trim();
            if (!t) return yield* new GatewayError({ message: `Give the cron ${what}.` });
            return t.slice(0, max);
          });
        const scheduleOf = (schedule: string, timezone: string) =>
          Effect.try({
            try: () => validateCron(schedule, timezone),
            catch: (e) => new GatewayError({ message: `Schedule: ${(e as Error).message}` }),
          });
        switch (op) {
          case "list":
            return yield* store.listCrons(botId);
          case "create": {
            if ((yield* store.listCrons(botId)).length >= MAX_CRONS)
              return yield* new GatewayError({
                message: `You already have ${MAX_CRONS} crons; delete one first.`,
              });
            const timezone = String(args.timezone ?? "").trim() || HOST_TIMEZONE;
            const schedule = yield* text(args.schedule, "a schedule", 120);
            yield* scheduleOf(schedule, timezone);
            const cron = yield* store.createCron({
              id: NodeCrypto.randomUUID(),
              botId,
              name: yield* text(args.name, "a name", 80),
              schedule,
              when: yield* text(args.when, "a description of when it runs", 120),
              timezone,
              instruction: yield* text(args.instruction, "an instruction", 4000),
              active: true,
              nextRunAt: null,
            });
            return yield* store.updateCron(cron.id, { nextRunAt: nextRunFor(cron, Date.now()) });
          }
          case "update": {
            const cron = yield* owned(args.id);
            const patch: Record<string, unknown> = {};
            for (const [key, max] of [
              ["name", 80],
              ["when", 120],
              ["instruction", 4000],
            ] as const)
              if (args[key] !== undefined) patch[key] = yield* text(args[key], key, max);
            const schedule =
              args.schedule === undefined
                ? cron.schedule
                : yield* text(args.schedule, "a schedule", 120);
            const timezone =
              args.timezone === undefined
                ? cron.timezone
                : String(args.timezone).trim() || HOST_TIMEZONE;
            yield* scheduleOf(schedule, timezone);
            const active = args.active === undefined ? cron.active : Boolean(args.active);
            const next = { ...cron, schedule, timezone };
            return yield* store.updateCron(cron.id, {
              ...patch,
              schedule,
              timezone,
              active,
              nextRunAt: active ? nextRunFor(next, Date.now()) : null,
            });
          }
          case "delete": {
            const cron = yield* owned(args.id);
            yield* store.deleteCron(cron.id);
            return { deleted: cron.name };
          }
          default:
            return yield* new GatewayError({ message: `Unknown cron operation ${op}.` });
        }
      }),
  });

  // ── crons: due ones go out every 30 s ──
  /** The bot's chat (one per bot), created if it has none yet. */
  const chatOf = (botId: string) =>
    Effect.gen(function* () {
      const threads = (yield* store.listThreads).filter((t) => t.botId === botId);
      const latest = threads.sort((a, b) => b.updatedAt - a.updatedAt)[0];
      return latest ?? (yield* service.createThread(botId, null));
    });

  function runCron(cron: Cron, trigger: "schedule" | "test") {
    return Effect.gen(function* () {
      const thread = yield* chatOf(cron.botId);
      const runId = NodeCrypto.randomUUID();
      yield* store.addCronRun({
        id: runId,
        cronId: cron.id,
        trigger,
        startedAt: Date.now(),
        status: "running",
        summary: "",
      });
      const runs = cronRuns.get(thread.id) ?? [];
      runs.push({ runId, started: false, name: cron.name });
      cronRuns.set(thread.id, runs);
      yield* service
        .send(thread.id, cron.instruction, [], [], { cron: { id: cron.id, name: cron.name } })
        .pipe(
          Effect.catch((e) =>
            Effect.gen(function* () {
              cronRuns.set(
                thread.id,
                (cronRuns.get(thread.id) ?? []).filter((r) => r.runId !== runId),
              );
              yield* store.finishCronRun(runId, "failed", e.message);
            }),
          ),
        );
      yield* store.updateCron(cron.id, { lastRunAt: Date.now() });
    });
  }

  const tick = Effect.gen(function* () {
    if (paused()) return; // they stay due, for after the restart
    const now = Date.now();
    for (const cron of yield* store.listCrons()) {
      if (!cron.active) continue;
      if (cron.nextRunAt === null || cron.nextRunAt > now + 1000) {
        // Never scheduled (or the clock jumped): put it back on its schedule.
        if (cron.nextRunAt === null)
          yield* store.updateCron(cron.id, { nextRunAt: nextRunFor(cron, now) });
        continue;
      }
      // Due. Missed runs (the gateway was off) collapse into this one; the next is from now.
      yield* store.updateCron(cron.id, { nextRunAt: nextRunFor(cron, now) });
      yield* runCron(cron, "schedule").pipe(Effect.ignore);
    }
  }).pipe(Effect.catchCause(() => Effect.void));
  const runTick = Effect.runForkWith(yield* Effect.context<never>());
  const cronTimer = setInterval(() => runTick(tick), 30_000);
  yield* Effect.addFinalizer(() => Effect.sync(() => clearInterval(cronTimer)));

  return service;
});

export const layer = Layer.effect(Orchestrator, make);
