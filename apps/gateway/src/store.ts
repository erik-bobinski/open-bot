import * as NodeCrypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import type {
  SearchHit,
  AppConnection,
  AppInput,
  MemoryNote,
  Bot,
  BotInput,
  PairedDevice,
  ProviderKind,
  Thread,
  ThreadEvent,
  ThreadEventEnvelope,
  ThreadStatus,
  Cron,
  CronRun,
  GatewaySettings,
} from "@open-bot/contracts";
import {
  GatewayError,
  AppInput as AppInputSchema,
  knownShape,
  PermissionRule,
  ThreadEvent as ThreadEventSchema,
} from "@open-bot/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { type ChatMessage, containing, MESSAGE_COLUMNS, rowToMessage } from "./chatMessages.ts";
import { GatewayConfig } from "./config.ts";
import { GROUP_MIGRATIONS, type GroupDb, makeGroupDb } from "./groups/groupDb.ts";
import * as Memory from "./memory/memoryDb.ts";
import { searchMessages } from "./search.ts";

/**
 * Durable state: bots, threads, and each thread's append-only event log.
 * `node:sqlite` is synchronous and in-process, which is exactly right for a single-user gateway.
 */
export interface StoreShape {
  readonly listBots: Effect.Effect<ReadonlyArray<Bot>>;

  // ── crons (docs: bots create them when asked; see orchestrator.ts "crons") ──
  readonly listCrons: (botId?: string) => Effect.Effect<ReadonlyArray<Cron>>;
  readonly getCron: (id: string) => Effect.Effect<Cron | undefined>;
  readonly createCron: (cron: Omit<Cron, "createdAt" | "lastRunAt">) => Effect.Effect<Cron>;
  readonly updateCron: (
    id: string,
    patch: Partial<
      Pick<
        Cron,
        | "name"
        | "schedule"
        | "when"
        | "timezone"
        | "instruction"
        | "active"
        | "nextRunAt"
        | "lastRunAt"
      >
    >,
  ) => Effect.Effect<Cron | undefined>;
  readonly deleteCron: (id: string) => Effect.Effect<void>;
  readonly listCronRuns: (cronId: string) => Effect.Effect<ReadonlyArray<CronRun>>;
  readonly addCronRun: (run: Omit<CronRun, "finishedAt">) => Effect.Effect<void>;
  readonly finishCronRun: (
    id: string,
    status: CronRun["status"],
    summary: string,
  ) => Effect.Effect<void>;
  /** Gateway-wide settings (Settings → Chat), with defaults for anything never set. */
  readonly getSettings: Effect.Effect<GatewaySettings>;
  readonly setSettings: (settings: GatewaySettings) => Effect.Effect<GatewaySettings>;
  /** Turns started per bot per local day since `sinceMs` (Settings → Usage). */
  readonly turnsByBotDay: (
    sinceMs: number,
  ) => Effect.Effect<ReadonlyArray<{ botId: string; date: string; turns: number }>>;
  /** Connected apps (MCP servers), oldest first. */
  readonly listApps: Effect.Effect<ReadonlyArray<AppConnection>>;
  readonly saveApp: (id: string | null, input: AppInput) => Effect.Effect<AppConnection>;
  readonly deleteApp: (id: string) => Effect.Effect<void>;
  readonly getBot: (id: string) => Effect.Effect<Bot | undefined>;
  readonly createBot: (input: BotInput) => Effect.Effect<Bot>;
  readonly updateBot: (id: string, input: BotInput) => Effect.Effect<Bot | undefined>;
  readonly deleteBot: (id: string) => Effect.Effect<ReadonlyArray<string>>;

  /** The bots' own chats (a group's seats aren't chats of their own: groups/groupDb.ts). */
  readonly listThreads: Effect.Effect<ReadonlyArray<Thread>>;
  /** Those and the seats. */
  readonly listAllThreads: Effect.Effect<ReadonlyArray<Thread>>;
  readonly groups: GroupDb;
  readonly getThread: (id: string) => Effect.Effect<Thread | undefined>;
  readonly createThread: (botId: string, title: string) => Effect.Effect<Thread>;
  readonly deleteThread: (id: string) => Effect.Effect<void>;
  readonly patchThread: (
    id: string,
    patch: Partial<Pick<Thread, "title" | "status" | "providerSessionId" | "lastMessagePreview">>,
  ) => Effect.Effect<Thread | undefined>;

  /**
   * Each agent's own session in a chat, and the last event it has had a turn for. They're kept per
   * agent because one can't open another's: a Codex thread means nothing to Claude.
   */
  readonly agentSession: (
    threadId: string,
    provider: ProviderKind,
  ) => Effect.Effect<{ readonly sessionId: string; readonly seenSeq: number } | null>;
  /** Null: it's gone, so the agent starts a new one next time. */
  readonly saveAgentSession: (
    threadId: string,
    provider: ProviderKind,
    sessionId: string | null,
  ) => Effect.Effect<void>;
  /** The agent knows everything in the chat up to now. */
  readonly markAgentSeen: (threadId: string, provider: ProviderKind) => Effect.Effect<void>;

  /** Messages with every word of `query` in them, newest first (search.ts). */
  readonly search: (query: string) => Effect.Effect<ReadonlyArray<SearchHit>>;
  /** A message in a chat by its id; null when there's none. */
  readonly messageOf: (threadId: string, itemId: string) => Effect.Effect<ChatMessage | null>;
  /** The user's latest message, or the latest with `words` in it. */
  readonly latestFromUser: (threadId: string, words: string) => Effect.Effect<ChatMessage | null>;

  /** The user's reactions in a chat that its bot hasn't been told about yet, oldest first. */
  readonly untoldReactions: (threadId: string) => Effect.Effect<ReadonlyArray<ThreadEventEnvelope>>;
  readonly markReactionsTold: (threadId: string, seq: number) => Effect.Effect<void>;

  /** Appends a persisted event and bumps the thread's `lastSeq`. */
  /** `visible: false` for events the user needn't notice (a quiet cron run). */
  readonly appendEvent: (
    threadId: string,
    event: ThreadEvent,
    visible?: boolean,
  ) => Effect.Effect<ThreadEventEnvelope>;
  /** A quiet cron run turned out to have news: it counts as unread after all. */
  readonly markVisible: (threadId: string) => Effect.Effect<void>;
  /** Memory instructions + digest that open every provider session for this bot. */
  readonly memoryPreamble: (botId: string) => Effect.Effect<string>;
  /** The bot's notes and the shared ones (Knowledge); edits from people, not the bot. */
  readonly listMemories: (botId: string) => Effect.Effect<ReadonlyArray<MemoryNote>>;
  readonly saveMemory: (
    botId: string,
    body: string,
    shared: boolean,
  ) => Effect.Effect<MemoryNote, GatewayError>;
  readonly updateMemory: (
    botId: string,
    id: string,
    body: string,
  ) => Effect.Effect<MemoryNote, GatewayError>;
  readonly forgetMemory: (botId: string, id: string) => Effect.Effect<void, GatewayError>;
  readonly listDevices: Effect.Effect<ReadonlyArray<PairedDevice>>;
  readonly createDevice: (name: string, tokenHash: string) => Effect.Effect<PairedDevice>;
  /** Its token's hash, or null when there's no such device. */
  readonly deleteDevice: (id: string) => Effect.Effect<string | null>;
  /** True (and records last-seen) when a device token hash is known. */
  readonly touchDeviceByTokenHash: (tokenHash: string) => Effect.Effect<boolean>;
  /**
   * The APNs token a paired device's app registered (null clears it). False when no paired
   * device has that token hash (e.g. the owner token), so nothing was stored.
   */
  readonly setDevicePushToken: (
    tokenHash: string,
    push: Pick<PushTarget, "token" | "environment" | "muted"> | null,
  ) => Effect.Effect<boolean>;
  /** Paired devices that registered for remote notifications. */
  readonly listPushTargets: Effect.Effect<ReadonlyArray<PushTarget>>;
  /** Remember which APNs environment a token works in (it's tried in both until one does). */
  readonly setPushEnvironment: (
    pushToken: string,
    environment: PushEnvironment,
  ) => Effect.Effect<void>;
  /** APNs says the token is dead (app deleted, notifications reset): stop sending to it. */
  readonly dropPushToken: (pushToken: string) => Effect.Effect<void>;

  readonly eventsAfter: (
    threadId: string,
    afterSeq: number,
  ) => Effect.Effect<ReadonlyArray<ThreadEventEnvelope>>;
  /** Events with `fromSeq <= seq < beforeSeq`. */
  readonly eventsBetween: (
    threadId: string,
    fromSeq: number,
    beforeSeq: number,
  ) => Effect.Effect<ReadonlyArray<ThreadEventEnvelope>>;
  /** Highest seq in the thread (0 when it has no events). */
  readonly lastSeq: (threadId: string) => Effect.Effect<number>;
  /**
   * Where a page of about `limit` events before `beforeSeq` should start so it doesn't begin
   * mid-turn: the latest TurnStarted at or before `beforeSeq - limit`, moved back to the user
   * message that started it. 1 when that reaches the beginning.
   */
  readonly pageStart: (threadId: string, beforeSeq: number, limit: number) => Effect.Effect<number>;
}

export type PushEnvironment = "production" | "sandbox";
export interface PushTarget {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly token: string;
  /** null until a send succeeds: try production, then sandbox. */
  readonly environment: PushEnvironment | null;
  /** The bots it doesn't want to hear from. */
  readonly muted: ReadonlyArray<string>;
}

export class Store extends Context.Service<Store, StoreShape>()("open-bot/Store") {}

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS crons (
     id TEXT PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
     name TEXT NOT NULL, schedule TEXT NOT NULL, when_text TEXT NOT NULL, timezone TEXT NOT NULL,
     instruction TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
     next_run_at INTEGER, last_run_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS cron_runs (
     id TEXT PRIMARY KEY, cron_id TEXT NOT NULL REFERENCES crons(id) ON DELETE CASCADE,
     trigger TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER,
     status TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS cron_runs_by_cron ON cron_runs (cron_id, started_at)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, input TEXT NOT NULL,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bots (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, emoji TEXT NOT NULL, provider TEXT NOT NULL,
     model TEXT, cwd TEXT NOT NULL, instructions TEXT NOT NULL, runtime_mode TEXT NOT NULL,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS threads (
     id TEXT PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
     title TEXT NOT NULL, status TEXT NOT NULL, provider_session_id TEXT,
     last_message_preview TEXT NOT NULL DEFAULT '', last_seq INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS thread_events (
     thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
     seq INTEGER NOT NULL, at INTEGER NOT NULL, event TEXT NOT NULL,
     PRIMARY KEY (thread_id, seq))`,
  `CREATE TABLE IF NOT EXISTS devices (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
     created_at INTEGER NOT NULL, last_seen_at INTEGER)`,
  ...GROUP_MIGRATIONS,
];

type Row = Record<string, unknown>;

/**
 * Chats used to remember one session, whichever agent's it was. Codex's ids are UUIDs of version 7;
 * the others' are version 4. A wrong guess costs nothing: the agent doesn't find it and starts anew.
 */
const migrateAgentSessions = (db: DatabaseSync) => {
  const known = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'agent_sessions'").get();
  if (known) return;
  db.exec(`CREATE TABLE agent_sessions (
     thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
     provider TEXT NOT NULL, session_id TEXT NOT NULL, seen_seq INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (thread_id, provider))`);
  db.exec(`INSERT INTO agent_sessions (thread_id, provider, session_id, seen_seq)
     SELECT t.id,
            CASE WHEN substr(t.provider_session_id, 15, 1) = '7' THEN 'codex'
                 WHEN b.provider = 'codex' THEN 'claude'
                 ELSE b.provider END,
            t.provider_session_id, t.last_seq
       FROM threads t JOIN bots b ON b.id = t.bot_id
      WHERE t.provider_session_id IS NOT NULL AND t.provider_session_id != ''`);
};
const RulesJson = Schema.Array(PermissionRule);

/**
 * Bots with a shape Open Bot no longer draws get a creature (stable per bot), and retired colors
 * are mapped, so every stored avatar decodes.
 */
const migrateAvatars = (db: DatabaseSync) => {
  const colors = new Set<string>([
    "white",
    "orange",
    "purple",
    "blue",
    "green",
    "red",
    "pink",
    "yellow",
    "teal",
    "sand",
    "gray",
  ]);
  const retiredColor: Record<string, string> = { black: "white" };
  const rows = db.prepare("SELECT id, avatar_shape, avatar_color FROM bots").all() as Array<Row>;
  for (const r of rows) {
    const id = String(r.id);
    const shape = knownShape(String(r.avatar_shape), id);
    let color = String(r.avatar_color);
    if (!colors.has(color)) color = retiredColor[color] ?? "white";
    if (shape !== r.avatar_shape || color !== r.avatar_color)
      db.prepare("UPDATE bots SET avatar_shape = ?, avatar_color = ? WHERE id = ?").run(
        shape,
        color,
        id,
      );
  }
};

const rowToBot = (r: Row): Bot => ({
  id: String(r.id),
  name: String(r.name),
  avatar: {
    shape: String(r.avatar_shape ?? "fox") as Bot["avatar"]["shape"],
    color: String(r.avatar_color ?? "white") as Bot["avatar"]["color"],
  },
  provider: r.provider as Bot["provider"],
  model: r.model == null ? null : String(r.model),
  cwd: String(r.cwd),
  instructions: String(r.instructions),
  runtimeMode: r.runtime_mode as Bot["runtimeMode"],
  computerUse: Number(r.computer_use ?? 0) === 1,
  computerDesktop: r.computer_desktop === "own" ? "own" : "mine",
  keepDesktopRunning: Number(r.keep_desktop_running ?? 0) === 1,
  reasoningEffort:
    r.reasoning_effort == null ? null : (String(r.reasoning_effort) as Bot["reasoningEffort"]),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

const rowToCron = (r: Row): Cron => ({
  id: String(r.id),
  botId: String(r.bot_id),
  name: String(r.name),
  schedule: String(r.schedule),
  when: String(r.when_text),
  timezone: String(r.timezone),
  instruction: String(r.instruction),
  active: Number(r.active) === 1,
  createdAt: Number(r.created_at),
  nextRunAt: r.next_run_at == null ? null : Number(r.next_run_at),
  lastRunAt: r.last_run_at == null ? null : Number(r.last_run_at),
});

const rowToCronRun = (r: Row): CronRun => ({
  id: String(r.id),
  cronId: String(r.cron_id),
  trigger: String(r.trigger),
  startedAt: Number(r.started_at),
  finishedAt: r.finished_at == null ? null : Number(r.finished_at),
  status: (["running", "done", "failed"].includes(String(r.status))
    ? String(r.status)
    : "failed") as CronRun["status"],
  summary: String(r.summary ?? ""),
});

const rowToThread = (r: Row): Thread => ({
  id: String(r.id),
  botId: String(r.bot_id),
  title: String(r.title),
  status: r.status as ThreadStatus,
  providerSessionId: r.provider_session_id == null ? null : String(r.provider_session_id),
  lastMessagePreview: String(r.last_message_preview),
  lastSeq: Number(r.last_seq),
  // Empty = nothing visible yet (a new chat whose only activity was a quiet cron run).
  lastVisibleSeq: Number(r.last_visible_seq ?? 0),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

const rowToDevice = (r: Row): PairedDevice => ({
  id: String(r.id),
  name: String(r.name),
  createdAt: Number(r.created_at),
  lastSeenAt: r.last_seen_at == null ? null : Number(r.last_seen_at),
});

const decodeEvent = Schema.decodeUnknownSync(Schema.fromJsonString(ThreadEventSchema));
const encodeEvent = Schema.encodeSync(Schema.fromJsonString(ThreadEventSchema));

export const make = Effect.gen(function* () {
  const config = yield* GatewayConfig;
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const db = new DatabaseSync(config.dbPath);
      // NORMAL: with a write-ahead log, a commit needn't wait for the disk (each event is one, and a
      // group chat writes hundreds). A power cut can lose the last few, never damage the file.
      db.exec(
        "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
      );
      for (const sql of MIGRATIONS) db.exec(sql);
      Memory.migrate(db);
      // Additive column migrations (idempotent).
      const botColumns = (db.prepare("PRAGMA table_info(bots)").all() as Array<Row>).map((c) =>
        String(c.name),
      );
      if (!botColumns.includes("computer_use"))
        db.exec("ALTER TABLE bots ADD COLUMN computer_use INTEGER NOT NULL DEFAULT 0");
      // Bots from before desktops of their own keep using the host's desktop.
      const threadColumns = (db.prepare("PRAGMA table_info(threads)").all() as Array<Row>).map(
        (c) => String(c.name),
      );
      if (!threadColumns.includes("last_visible_seq")) {
        db.exec("ALTER TABLE threads ADD COLUMN last_visible_seq INTEGER");
        db.exec("UPDATE threads SET last_visible_seq = last_seq");
      }
      // A member's seat in a group chat, rather than a chat of its own.
      if (!threadColumns.includes("group_id"))
        db.exec("ALTER TABLE threads ADD COLUMN group_id TEXT");
      if (!threadColumns.includes("reactions_seq")) {
        db.exec("ALTER TABLE threads ADD COLUMN reactions_seq INTEGER NOT NULL DEFAULT 0");
        db.exec("UPDATE threads SET reactions_seq = last_seq");
      }
      const deviceColumns = (db.prepare("PRAGMA table_info(devices)").all() as Array<Row>).map(
        (c) => String(c.name),
      );
      if (!deviceColumns.includes("push_token"))
        db.exec("ALTER TABLE devices ADD COLUMN push_token TEXT");
      if (!deviceColumns.includes("push_env"))
        db.exec("ALTER TABLE devices ADD COLUMN push_env TEXT");
      if (!deviceColumns.includes("push_muted"))
        db.exec("ALTER TABLE devices ADD COLUMN push_muted TEXT");
      if (!botColumns.includes("keep_desktop_running"))
        db.exec("ALTER TABLE bots ADD COLUMN keep_desktop_running INTEGER NOT NULL DEFAULT 0");
      if (!botColumns.includes("computer_desktop"))
        db.exec("ALTER TABLE bots ADD COLUMN computer_desktop TEXT NOT NULL DEFAULT 'mine'");
      if (!botColumns.includes("reasoning_effort"))
        db.exec("ALTER TABLE bots ADD COLUMN reasoning_effort TEXT");
      if (!botColumns.includes("avatar_shape"))
        db.exec("ALTER TABLE bots ADD COLUMN avatar_shape TEXT NOT NULL DEFAULT 'fox'");
      if (!botColumns.includes("avatar_color"))
        db.exec("ALTER TABLE bots ADD COLUMN avatar_color TEXT NOT NULL DEFAULT 'white'");
      migrateAvatars(db);
      migrateAgentSessions(db);
      // Runs that were going when the gateway stopped won't finish.
      db.prepare(
        "UPDATE cron_runs SET status = 'failed', summary = 'The gateway restarted during this run.', finished_at = ? WHERE status = 'running'",
      ).run(Date.now());
      // Early bots stored Claude Code's shorthand ("sonnet"); pin them to the exact models the
      // picker offers so the label and the model actually used agree.
      for (const [alias, id] of [
        ["opus", "claude-opus-5-5"],
        ["sonnet", "claude-sonnet-5-5"],
        ["haiku", "claude-haiku-5-5"],
        ["fable", "claude-fable-5-2"],
      ] as const)
        db.prepare("UPDATE bots SET model = ? WHERE provider = 'claude' AND model = ?").run(
          id,
          alias,
        );
      // A turn that was cut off: its agent was there for it, so it isn't told about it again.
      db.exec(`UPDATE agent_sessions SET seen_seq = t.last_seq
                 FROM threads t JOIN bots b ON b.id = t.bot_id
                WHERE t.id = agent_sessions.thread_id AND b.provider = agent_sessions.provider
                  AND t.status IN ('running', 'waiting')`);
      // A gateway restart kills every provider process, so nothing can still be running.
      db.exec("UPDATE threads SET status = 'idle' WHERE status IN ('running', 'waiting')");
      return db;
    }),
    (db) => Effect.sync(() => db.close()),
  );

  const now = () => Date.now();
  const all = (sql: string, ...params: Array<string | number | null>) =>
    db.prepare(sql).all(...params) as Array<Row>;
  const one = (sql: string, ...params: Array<string | number | null>) =>
    db.prepare(sql).get(...params) as Row | undefined;
  const run = (sql: string, ...params: Array<string | number | null>) =>
    db.prepare(sql).run(...params);

  const getBot = (id: string) =>
    Effect.sync(() => {
      const r = one("SELECT * FROM bots WHERE id = ?", id);
      return r ? rowToBot(r) : undefined;
    });
  const getThread = (id: string) =>
    Effect.sync(() => {
      const r = one("SELECT * FROM threads WHERE id = ?", id);
      return r ? rowToThread(r) : undefined;
    });

  const readSettings = (): GatewaySettings => {
    const midTurn = one("SELECT value FROM settings WHERE key = 'midTurn'")?.value;
    let rules: GatewaySettings["rules"] = [];
    try {
      const raw = one("SELECT value FROM settings WHERE key = 'rules'")?.value;
      if (typeof raw === "string") rules = Schema.decodeUnknownSync(RulesJson)(JSON.parse(raw));
    } catch {
      rules = [];
    }
    return { midTurn: midTurn === "queue" ? "queue" : "steer", rules };
  };

  return Store.of({
    listCrons: (botId) =>
      Effect.sync(() =>
        (botId
          ? all("SELECT * FROM crons WHERE bot_id = ? ORDER BY created_at", botId)
          : all("SELECT * FROM crons ORDER BY created_at")
        ).map(rowToCron),
      ),
    getCron: (id) =>
      Effect.sync(() => {
        const r = one("SELECT * FROM crons WHERE id = ?", id);
        return r ? rowToCron(r) : undefined;
      }),
    createCron: (c) =>
      Effect.sync(() => {
        run(
          `INSERT INTO crons (id, bot_id, name, schedule, when_text, timezone, instruction, active, created_at, next_run_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          c.id,
          c.botId,
          c.name,
          c.schedule,
          c.when,
          c.timezone,
          c.instruction,
          c.active ? 1 : 0,
          now(),
          c.nextRunAt,
        );
        return rowToCron(one("SELECT * FROM crons WHERE id = ?", c.id)!);
      }),
    updateCron: (id, patch) =>
      Effect.sync(() => {
        const columns: Record<string, string> = {
          name: "name",
          schedule: "schedule",
          when: "when_text",
          timezone: "timezone",
          instruction: "instruction",
          active: "active",
          nextRunAt: "next_run_at",
          lastRunAt: "last_run_at",
        };
        for (const [key, value] of Object.entries(patch)) {
          const column = columns[key];
          if (!column || value === undefined) continue;
          run(
            `UPDATE crons SET ${column} = ? WHERE id = ?`,
            typeof value === "boolean" ? (value ? 1 : 0) : (value as string | number | null),
            id,
          );
        }
        const r = one("SELECT * FROM crons WHERE id = ?", id);
        return r ? rowToCron(r) : undefined;
      }),
    deleteCron: (id) => Effect.sync(() => void run("DELETE FROM crons WHERE id = ?", id)),
    listCronRuns: (cronId) =>
      Effect.sync(() =>
        all(
          "SELECT * FROM cron_runs WHERE cron_id = ? ORDER BY started_at DESC LIMIT 20",
          cronId,
        ).map(rowToCronRun),
      ),
    addCronRun: (r) =>
      Effect.sync(() => {
        run(
          "INSERT INTO cron_runs (id, cron_id, trigger, started_at, status, summary) VALUES (?, ?, ?, ?, ?, ?)",
          r.id,
          r.cronId,
          r.trigger,
          r.startedAt,
          r.status,
          r.summary,
        );
        // Keep the 20 most recent per cron.
        run(
          `DELETE FROM cron_runs WHERE cron_id = ? AND id NOT IN
             (SELECT id FROM cron_runs WHERE cron_id = ? ORDER BY started_at DESC LIMIT 20)`,
          r.cronId,
          r.cronId,
        );
      }),
    finishCronRun: (id, status, summary) =>
      Effect.sync(
        () =>
          void run(
            "UPDATE cron_runs SET status = ?, summary = ?, finished_at = ? WHERE id = ?",
            status,
            summary,
            now(),
            id,
          ),
      ),
    getSettings: Effect.sync(() => readSettings()),
    setSettings: (settings) =>
      Effect.sync(() => {
        run(
          "INSERT INTO settings (key, value) VALUES ('midTurn', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          settings.midTurn,
        );
        if (settings.rules !== undefined)
          run(
            "INSERT INTO settings (key, value) VALUES ('rules', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            JSON.stringify(settings.rules),
          );
        return readSettings();
      }),
    turnsByBotDay: (sinceMs) =>
      Effect.sync(() =>
        all(
          `SELECT t.bot_id AS bot_id, date(e.at / 1000, 'unixepoch', 'localtime') AS day,
                  count(*) AS turns
             FROM thread_events e JOIN threads t ON t.id = e.thread_id
            WHERE e.at >= ? AND e.event LIKE '{"_tag":"TurnStarted"%'
            GROUP BY t.bot_id, day ORDER BY day`,
          sinceMs,
        ).map((r) => ({ botId: String(r.bot_id), date: String(r.day), turns: Number(r.turns) })),
      ),
    listApps: Effect.sync(() =>
      all("SELECT * FROM apps ORDER BY created_at").flatMap((r) => {
        try {
          const input = Schema.decodeUnknownSync(AppInputSchema)(JSON.parse(String(r.input)));
          return [
            {
              id: String(r.id),
              ...input,
              createdAt: Number(r.created_at),
              updatedAt: Number(r.updated_at),
            },
          ];
        } catch {
          return [];
        }
      }),
    ),
    saveApp: (id, input) =>
      Effect.sync(() => {
        const at = now();
        const appId = id ?? NodeCrypto.randomUUID();
        const existing = one("SELECT created_at FROM apps WHERE id = ?", appId);
        run(
          `INSERT INTO apps (id, input, created_at, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET input = excluded.input, updated_at = excluded.updated_at`,
          appId,
          JSON.stringify(input),
          existing ? Number(existing.created_at) : at,
          at,
        );
        return {
          id: appId,
          ...input,
          createdAt: existing ? Number(existing.created_at) : at,
          updatedAt: at,
        };
      }),
    deleteApp: (id) => Effect.sync(() => void run("DELETE FROM apps WHERE id = ?", id)),
    listBots: Effect.sync(() => all("SELECT * FROM bots ORDER BY created_at").map(rowToBot)),
    getBot,
    createBot: (input) =>
      Effect.sync(() => {
        const id = NodeCrypto.randomUUID();
        const t = now();
        run(
          `INSERT INTO bots (id, name, emoji, avatar_shape, avatar_color, provider, model, cwd, instructions, runtime_mode, computer_use, computer_desktop, keep_desktop_running, reasoning_effort, created_at, updated_at)
           VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          input.name,
          input.avatar.shape,
          input.avatar.color,
          input.provider,
          input.model,
          input.cwd,
          input.instructions,
          input.runtimeMode,
          input.computerUse ? 1 : 0,
          input.computerDesktop ?? "own",
          input.keepDesktopRunning ? 1 : 0,
          input.reasoningEffort ?? null,
          t,
          t,
        );
        return rowToBot(one("SELECT * FROM bots WHERE id = ?", id)!);
      }),
    updateBot: (id, input) =>
      Effect.sync(() => {
        run(
          `UPDATE bots SET name = ?, avatar_shape = ?, avatar_color = ?, provider = ?, model = ?, cwd = ?, instructions = ?,
             runtime_mode = ?, computer_use = ?,
             computer_desktop = COALESCE(?, computer_desktop),
             keep_desktop_running = COALESCE(?, keep_desktop_running),
             reasoning_effort = CASE WHEN ? THEN ? ELSE reasoning_effort END,
             updated_at = ? WHERE id = ?`,
          input.name,
          input.avatar.shape,
          input.avatar.color,
          input.provider,
          input.model,
          input.cwd,
          input.instructions,
          input.runtimeMode,
          input.computerUse ? 1 : 0,
          input.computerDesktop ?? null,
          input.keepDesktopRunning === undefined ? null : input.keepDesktopRunning ? 1 : 0,
          // Left out by apps from before the setting: keep what's saved.
          input.reasoningEffort === undefined ? 0 : 1,
          input.reasoningEffort ?? null,
          now(),
          id,
        );
        const r = one("SELECT * FROM bots WHERE id = ?", id);
        return r ? rowToBot(r) : undefined;
      }),
    deleteBot: (id) =>
      Effect.sync(() => {
        Memory.deleteBotMemories(db, id);
        const threadIds = all("SELECT id FROM threads WHERE bot_id = ?", id).map((r) =>
          String(r.id),
        );
        run("DELETE FROM bots WHERE id = ?", id);
        return threadIds;
      }),

    listThreads: Effect.sync(() =>
      all("SELECT * FROM threads WHERE group_id IS NULL ORDER BY updated_at DESC").map(rowToThread),
    ),
    listAllThreads: Effect.sync(() =>
      all("SELECT * FROM threads ORDER BY updated_at DESC").map(rowToThread),
    ),
    groups: makeGroupDb(db),
    search: (query) => Effect.sync(() => searchMessages(db, query)),
    getThread,
    createThread: (botId, title) =>
      Effect.sync(() => {
        const id = NodeCrypto.randomUUID();
        const t = now();
        run(
          `INSERT INTO threads (id, bot_id, title, status, created_at, updated_at) VALUES (?, ?, ?, 'idle', ?, ?)`,
          id,
          botId,
          title,
          t,
          t,
        );
        return rowToThread(one("SELECT * FROM threads WHERE id = ?", id)!);
      }),
    deleteThread: (id) => Effect.sync(() => void run("DELETE FROM threads WHERE id = ?", id)),
    patchThread: (id, patch) =>
      Effect.sync(() => {
        const sets: Array<string> = [];
        const params: Array<string | number | null> = [];
        const columns = {
          title: "title",
          status: "status",
          providerSessionId: "provider_session_id",
          lastMessagePreview: "last_message_preview",
        } as const;
        for (const [key, column] of Object.entries(columns)) {
          const value = patch[key as keyof typeof columns];
          if (value === undefined) continue;
          sets.push(`${column} = ?`);
          params.push(value);
        }
        sets.push("updated_at = ?");
        params.push(now());
        run(`UPDATE threads SET ${sets.join(", ")} WHERE id = ?`, ...params, id);
        const r = one("SELECT * FROM threads WHERE id = ?", id);
        return r ? rowToThread(r) : undefined;
      }),

    agentSession: (threadId, provider) =>
      Effect.sync(() => {
        const r = one(
          "SELECT session_id, seen_seq FROM agent_sessions WHERE thread_id = ? AND provider = ?",
          threadId,
          provider,
        );
        return r ? { sessionId: String(r.session_id), seenSeq: Number(r.seen_seq) } : null;
      }),
    saveAgentSession: (threadId, provider, sessionId) =>
      Effect.sync(() => {
        if (sessionId === null)
          run(
            "DELETE FROM agent_sessions WHERE thread_id = ? AND provider = ?",
            threadId,
            provider,
          );
        // A new session has seen nothing yet; the same one again keeps its place.
        else
          run(
            `INSERT INTO agent_sessions (thread_id, provider, session_id) VALUES (?, ?, ?)
             ON CONFLICT (thread_id, provider) DO UPDATE SET session_id = excluded.session_id,
               seen_seq = CASE WHEN session_id = excluded.session_id THEN seen_seq ELSE 0 END`,
            threadId,
            provider,
            sessionId,
          );
      }),
    markAgentSeen: (threadId, provider) =>
      Effect.sync(
        () =>
          void run(
            `UPDATE agent_sessions SET seen_seq = (SELECT last_seq FROM threads WHERE id = thread_id)
              WHERE thread_id = ? AND provider = ?`,
            threadId,
            provider,
          ),
      ),

    messageOf: (threadId, itemId) =>
      Effect.sync(() =>
        rowToMessage(
          one(
            `SELECT ${MESSAGE_COLUMNS} FROM thread_events
              WHERE thread_id = ? AND json_extract(event, '$.itemId') = ?
                AND json_extract(event, '$._tag') IN ('UserMessage', 'AssistantMessage')
              ORDER BY seq DESC LIMIT 1`,
            threadId,
            itemId,
          ),
        ),
      ),
    latestFromUser: (threadId, words) =>
      Effect.sync(() =>
        rowToMessage(
          one(
            `SELECT ${MESSAGE_COLUMNS} FROM thread_events
              WHERE thread_id = ? AND json_extract(event, '$._tag') = 'UserMessage'
                AND json_extract(event, '$.cron') IS NULL AND json_extract(event, '$.fromBot') IS NULL
                AND json_extract(event, '$.text') LIKE ? ESCAPE '\\'
              ORDER BY seq DESC LIMIT 1`,
            threadId,
            containing(words),
          ),
        ),
      ),

    untoldReactions: (threadId) =>
      Effect.sync(() =>
        all(
          `SELECT seq, at, event FROM thread_events
            WHERE thread_id = ? AND seq > (SELECT reactions_seq FROM threads WHERE id = thread_id)
              AND json_extract(event, '$._tag') = 'Reacted' AND json_extract(event, '$.bot') IS NULL
            ORDER BY seq`,
          threadId,
        ).map((r) => ({
          threadId,
          seq: Number(r.seq),
          at: Number(r.at),
          ephemeral: false,
          event: decodeEvent(String(r.event)),
        })),
      ),
    markReactionsTold: (threadId, seq) =>
      Effect.sync(
        () => void run("UPDATE threads SET reactions_seq = ? WHERE id = ?", seq, threadId),
      ),

    markVisible: (threadId) =>
      Effect.sync(
        () => void run("UPDATE threads SET last_visible_seq = last_seq WHERE id = ?", threadId),
      ),
    appendEvent: (threadId, event, visible = true) =>
      Effect.sync(() => {
        const at = now();
        db.exec("BEGIN IMMEDIATE");
        try {
          const r = one("SELECT last_seq FROM threads WHERE id = ?", threadId);
          const seq = Number(r?.last_seq ?? 0) + 1;
          run(
            "INSERT INTO thread_events (thread_id, seq, at, event) VALUES (?, ?, ?, ?)",
            threadId,
            seq,
            at,
            encodeEvent(event),
          );
          run(
            visible
              ? "UPDATE threads SET last_seq = ?, last_visible_seq = ?, updated_at = ? WHERE id = ?"
              : "UPDATE threads SET last_seq = ?, updated_at = ? WHERE id = ?",
            ...(visible ? [seq, seq] : [seq]),
            at,
            threadId,
          );
          db.exec("COMMIT");
          return { threadId, seq, at, ephemeral: false, event } satisfies ThreadEventEnvelope;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),
    memoryPreamble: (botId) => Effect.sync(() => Memory.memoryPreamble(db, botId)),
    listMemories: (botId) => Effect.sync(() => Memory.listMemories(db, botId)),
    saveMemory: (botId, body, shared) =>
      Effect.try({
        try: () => Memory.saveMemory(db, botId, body, shared).entry,
        catch: (e) => new GatewayError({ message: (e as Error).message }),
      }),
    updateMemory: (botId, id, body) =>
      Effect.try({
        try: () => Memory.updateMemory(db, botId, id, body),
        catch: (e) => new GatewayError({ message: (e as Error).message }),
      }),
    forgetMemory: (botId, id) =>
      Effect.try({
        try: () => void Memory.forgetMemory(db, botId, id),
        catch: (e) => new GatewayError({ message: (e as Error).message }),
      }),
    listDevices: Effect.sync(() =>
      all("SELECT * FROM devices ORDER BY created_at").map(rowToDevice),
    ),
    createDevice: (name, tokenHash) =>
      Effect.sync(() => {
        const id = NodeCrypto.randomUUID();
        run(
          "INSERT INTO devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)",
          id,
          name,
          tokenHash,
          now(),
        );
        return rowToDevice(one("SELECT * FROM devices WHERE id = ?", id)!);
      }),
    deleteDevice: (id) =>
      Effect.sync(() => {
        const row = db.prepare("SELECT token_hash FROM devices WHERE id = ?").get(id);
        run("DELETE FROM devices WHERE id = ?", id);
        return row ? String(row["token_hash"]) : null;
      }),
    touchDeviceByTokenHash: (tokenHash) =>
      Effect.sync(
        () =>
          run("UPDATE devices SET last_seen_at = ? WHERE token_hash = ?", now(), tokenHash)
            .changes > 0,
      ),
    setDevicePushToken: (tokenHash, push) =>
      Effect.sync(() => {
        if (push) {
          // A phone re-paired under a new device keeps one registration: the newest.
          run(
            "UPDATE devices SET push_token = NULL, push_env = NULL WHERE push_token = ? AND token_hash != ?",
            push.token,
            tokenHash,
          );
        }
        return (
          run(
            "UPDATE devices SET push_token = ?, push_env = ?, push_muted = ? WHERE token_hash = ?",
            push?.token ?? null,
            push?.environment ?? null,
            push ? JSON.stringify(push.muted) : null,
            tokenHash,
          ).changes > 0
        );
      }),
    listPushTargets: Effect.sync(() =>
      all("SELECT * FROM devices WHERE push_token IS NOT NULL").map((r): PushTarget => ({
        deviceId: String(r.id),
        deviceName: String(r.name),
        token: String(r.push_token),
        environment: r.push_env === "production" || r.push_env === "sandbox" ? r.push_env : null,
        muted: r.push_muted ? (JSON.parse(String(r.push_muted)) as string[]) : [],
      })),
    ),
    setPushEnvironment: (pushToken, environment) =>
      Effect.sync(
        () =>
          void run("UPDATE devices SET push_env = ? WHERE push_token = ?", environment, pushToken),
      ),
    dropPushToken: (pushToken) =>
      Effect.sync(
        () =>
          void run(
            "UPDATE devices SET push_token = NULL, push_env = NULL WHERE push_token = ?",
            pushToken,
          ),
      ),

    eventsBetween: (threadId, fromSeq, beforeSeq) =>
      Effect.sync(() =>
        all(
          "SELECT seq, at, event FROM thread_events WHERE thread_id = ? AND seq >= ? AND seq < ? ORDER BY seq",
          threadId,
          fromSeq,
          beforeSeq,
        ).map((r): ThreadEventEnvelope => ({
          threadId,
          seq: Number(r.seq),
          at: Number(r.at),
          ephemeral: false,
          event: decodeEvent(String(r.event)),
        })),
      ),

    lastSeq: (threadId) =>
      Effect.sync(() =>
        Number(
          one("SELECT MAX(seq) AS seq FROM thread_events WHERE thread_id = ?", threadId)?.seq ?? 0,
        ),
      ),

    pageStart: (threadId, beforeSeq, limit) =>
      Effect.sync(() => {
        const cutoff = beforeSeq - Math.max(1, Math.floor(limit));
        if (cutoff <= 1) return 1;
        const tagged = (tag: string, atMost: number) =>
          one(
            `SELECT MAX(seq) AS seq FROM thread_events
             WHERE thread_id = ? AND seq <= ? AND json_extract(event, '$._tag') = ?`,
            threadId,
            atMost,
            tag,
          )?.seq;
        const turn = tagged("TurnStarted", cutoff);
        if (turn == null) return 1;
        const asked = tagged("UserMessage", Number(turn) - 1);
        return Math.max(1, Number(asked ?? turn));
      }),

    eventsAfter: (threadId, afterSeq) =>
      Effect.sync(() =>
        all(
          "SELECT seq, at, event FROM thread_events WHERE thread_id = ? AND seq > ? ORDER BY seq",
          threadId,
          afterSeq,
        ).map((r): ThreadEventEnvelope => ({
          threadId,
          seq: Number(r.seq),
          at: Number(r.at),
          ephemeral: false,
          event: decodeEvent(String(r.event)),
        })),
      ),
  });
});

export const layer = Layer.effect(Store, make);
