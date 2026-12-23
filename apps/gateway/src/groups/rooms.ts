import * as NodeCrypto from "node:crypto";

import {
  type AttachmentUpload,
  type Bot,
  type Citation,
  GatewayError,
  type Group,
  type GroupInput,
  type GroupsEvent,
  type GroupTurn,
  MAX_GROUP_BOTS,
  NotFoundError,
  type ThreadEvent,
  type ThreadEventEnvelope,
} from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import type { AttachmentsShape, SavedAttachment } from "../attachments.ts";
import type { StoreShape } from "../store.ts";
import type { Seat, StoredGroup } from "./groupDb.ts";
import {
  groupPreamble,
  MAX_BOT_MESSAGES,
  mayBeSilent,
  type Member,
  type Readers,
  readersOfBot,
  readersOfUser,
  shownSteps,
  spoken,
  turnText,
} from "./groupTalk.ts";

/** How a seat's turn ended. */
export interface SeatResult {
  readonly status: "completed" | "interrupted" | "failed" | "timeout";
  readonly error: string | null;
  readonly reply: string;
}

/** What rooms need from the orchestrator, which runs the seats' turns like any chat's. */
export interface RoomDeps {
  readonly store: StoreShape;
  readonly attachments: AttachmentsShape;
  readonly hubFor: (id: string) => Effect.Effect<PubSub.PubSub<ThreadEventEnvelope>>;
  readonly forgetHub: (id: string) => void;
  /** Marks a seat busy; false when it already is. */
  readonly claim: (threadId: string) => boolean;
  readonly release: (threadId: string) => void;
  /** Runs a turn on a claimed seat in the background, then `done`. */
  readonly run: (
    threadId: string,
    text: string,
    files: ReadonlyArray<SavedAttachment>,
    done: (result: SeatResult) => Effect.Effect<void>,
  ) => Effect.Effect<void>;
  /** Adds to a seat's running turn; false when its agent can't take it now. */
  readonly steer: (
    threadId: string,
    text: string,
    files: ReadonlyArray<SavedAttachment>,
  ) => Effect.Effect<boolean>;
  readonly interrupt: (threadId: string) => Effect.Effect<void>;
  readonly close: (threadId: string) => Effect.Effect<void>;
}

/** What's going on in a group between two messages of the user's. In memory: a restart ends it. */
interface Room {
  /** Members in a turn, and what they're doing. */
  readonly turns: Map<string, GroupTurn>;
  /** Members with something new to read, waiting for their turn (see Readers). */
  readonly waiting: Map<string, "now" | "later">;
  /** Members whose running turn is about something the user said. */
  readonly answering: Set<string>;
  /** The user's last message was for the whole group. */
  open: boolean;
  botMessages: number;
  /** Stopped by the user, or it went on long enough: quiet until they write again. */
  paused: boolean;
}

/** A seat's agent process stops after this long without a turn; its session resumes later. */
const IDLE_CLOSE_MS = 10 * 60_000;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 140);

export const makeRooms = (deps: RoomDeps) =>
  Effect.gen(function* () {
    const { store, attachments } = deps;
    const db = store.groups;
    const hub = yield* PubSub.unbounded<GroupsEvent>();
    const rooms = new Map<string, Room>();
    const seats = new Map<string, Seat>(db.seats().map((s) => [s.threadId, s]));
    const idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
    /** Streamed text per seat, to tell a reply being written from one that may stay silent. */
    const partials = new Map<string, string>();
    const fork = Effect.runForkWith(yield* Effect.context<never>());

    const roomOf = (groupId: string): Room => {
      const existing = rooms.get(groupId);
      if (existing) return existing;
      const room: Room = {
        turns: new Map(),
        waiting: new Map(),
        answering: new Set(),
        open: true,
        botMessages: 0,
        paused: false,
      };
      rooms.set(groupId, room);
      return room;
    };
    const live = (group: StoredGroup): Group => ({
      ...group,
      turns: [...(rooms.get(group.id)?.turns.values() ?? [])],
    });
    const publish = (groupId: string) =>
      Effect.suspend(() => {
        const group = db.get(groupId);
        return group
          ? PubSub.publish(hub, { _tag: "GroupUpserted", group: live(group) })
          : Effect.void;
      });
    const need = (groupId: string) =>
      Effect.suspend(() => {
        const group = db.get(groupId);
        return group
          ? Effect.succeed(group)
          : Effect.fail(new NotFoundError({ entity: "group chat", id: groupId }));
      });

    const memberOf = (bot: Bot): Member => ({
      id: bot.id,
      name: bot.name,
      about: (bot.instructions.trim().split("\n")[0] ?? "").trim().slice(0, 200),
    });
    const members = (group: StoredGroup) =>
      store.listBots.pipe(
        Effect.map((bots) =>
          group.memberIds.flatMap((id) => {
            const bot = bots.find((b) => b.id === id);
            return bot ? [memberOf(bot)] : [];
          }),
        ),
      );

    /** Adds to the group's log and shows it to whoever has the chat open. */
    const post = (
      groupId: string,
      botId: string | null,
      event: ThreadEvent,
      options?: { quiet?: boolean; preview?: string | undefined },
    ) =>
      Effect.gen(function* () {
        const envelope = db.append(groupId, botId, event, options);
        yield* PubSub.publish(yield* deps.hubFor(groupId), envelope);
        return envelope;
      });

    const setTurn = (seat: Seat, turn: Omit<GroupTurn, "botId"> | null) =>
      Effect.suspend(() => {
        const room = roomOf(seat.groupId);
        const now = room.turns.get(seat.botId);
        if (turn === null) {
          if (!room.turns.delete(seat.botId)) return Effect.void;
        } else {
          if (
            now?.phase === turn.phase &&
            now.tool?.title === turn.tool?.title &&
            now.tool?.kind === turn.tool?.kind
          )
            return Effect.void;
          room.turns.set(seat.botId, { botId: seat.botId, ...turn });
        }
        return publish(seat.groupId);
      });

    // ── turns ──────────────────────────────────────────────────────────────────
    /** What's new to a seat as one turn's text and files, or null when there's nothing to read. */
    const unread = (group: StoredGroup, seat: Seat, steer = false) =>
      Effect.gen(function* () {
        const current = yield* members(group);
        const me = current.find((m) => m.id === seat.botId);
        const at = db.seat(group.id, seat.botId);
        if (!me || !at) return null;
        const events = db.eventsAfter(group.id, at.seenSeq);
        const last = events.at(-1)?.seq ?? at.seenSeq;
        const known = [...current];
        for (const { event } of events)
          if (event._tag === "MemberRemoved" && !known.some((m) => m.id === event.bot.id))
            known.push({ ...event.bot, about: "" });
        const text = turnText({
          events,
          me,
          members: known,
          authorOf: (itemId) => {
            const id = db.authorOf(group.id, itemId);
            return id ? (known.find((m) => m.id === id)?.name ?? "a bot") : null;
          },
          myMessage: (itemId) =>
            db.authorOf(group.id, itemId) === me.id
              ? (db.messageOf(group.id, itemId)?.text ?? null)
              : null,
          steer,
        });
        const refs = events.flatMap(({ event }) =>
          event._tag === "UserMessage" ? (event.attachments ?? []) : [],
        );
        const files = (yield* Effect.forEach(refs, (f) => attachments.find(group.id, f.id))).filter(
          (f): f is SavedAttachment => f !== undefined,
        );
        return {
          text,
          files,
          last,
          fromUser: events.some(({ event }) => event._tag === "UserMessage"),
        };
      });

    /** Gives a member its turn if it's free and has something to read. */
    const take = (groupId: string, botId: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        const seat = db.seat(groupId, botId);
        const group = db.get(groupId);
        if (!seat || !group) return;
        const room = roomOf(groupId);
        if (!deps.claim(seat.threadId)) {
          room.waiting.set(botId, "now"); // reads it when its turn ends
          return;
        }
        yield* Effect.gen(function* () {
          room.waiting.delete(botId);
          const next = yield* unread(group, seat);
          // Nothing to read yet (someone joined, its own post): that waits for its next turn.
          if (!next?.text) return deps.release(seat.threadId);
          db.setSeen(seat, next.last);
          clearTimeout(idleTimers.get(seat.threadId));
          partials.delete(seat.threadId);
          if (next.fromUser) room.answering.add(botId);
          else room.answering.delete(botId);
          const startSeq = yield* store.lastSeq(seat.threadId);
          yield* setTurn(seat, { phase: "reading", tool: null });
          yield* deps.run(seat.threadId, next.text, next.files, (result) =>
            finished(seat, startSeq, result),
          );
        }).pipe(Effect.onError(() => Effect.sync(() => deps.release(seat.threadId))));
      });

    /** Starts the turns that can start now. */
    const settle = (groupId: string): Effect.Effect<void> =>
      Effect.suspend(() => {
        const room = roomOf(groupId);
        if (room.paused) {
          room.waiting.clear();
          return Effect.void;
        }
        const due = [...room.waiting].filter(([id, when]) => when === "now" && !room.turns.has(id));
        // Someone waiting on the user's approval doesn't hold up the others.
        const talking = [...room.turns.values()].some((t) => t.phase !== "waiting");
        const list =
          due.length > 0 || talking ? due : [...room.waiting].filter(([id]) => !room.turns.has(id));
        return Effect.forEach(list, ([id]) => take(groupId, id), { discard: true });
      });

    const queueReaders = (room: Room, readers: Readers) => {
      for (const id of readers.now) room.waiting.set(id, "now");
      for (const id of readers.later) if (!room.waiting.has(id)) room.waiting.set(id, "later");
    };

    /** A member's turn is over: post what it said (if anything), and let the others read it. */
    const finished = (seat: Seat, startSeq: number, result: SeatResult): Effect.Effect<void> =>
      Effect.gen(function* () {
        const group = db.get(seat.groupId);
        const bot = yield* store.getBot(seat.botId);
        const room = roomOf(seat.groupId);
        const answered = room.answering.delete(seat.botId);
        partials.delete(seat.threadId);
        const stillHere = group?.memberIds.includes(seat.botId) === true;
        if (!group || !bot || !stillHere) {
          room.turns.delete(seat.botId);
          return;
        }
        const text = spoken(result.reply, bot.name);
        const quiet = text === null || result.status !== "completed";
        const steps = shownSteps(yield* store.eventsAfter(seat.threadId, startSeq), quiet);
        for (const step of steps) yield* post(group.id, bot.id, step, { quiet: text === null });
        if (text !== null && result.status !== "failed") {
          yield* post(
            group.id,
            bot.id,
            { _tag: "AssistantMessage", itemId: NodeCrypto.randomUUID(), text },
            { preview: oneLine(text) },
          );
          room.botMessages++;
          if (result.status === "completed" && !room.paused) {
            const list = yield* members(group);
            queueReaders(room, readersOfBot(text, bot.id, list, answered && room.open));
          }
        } else if (result.status === "failed") {
          yield* post(group.id, bot.id, {
            _tag: "Notice",
            level: "error",
            text: `${bot.name} couldn't answer: ${result.error ?? "its turn failed."}`,
          });
        }
        room.turns.delete(seat.botId);
        if (!room.paused && room.botMessages >= MAX_BOT_MESSAGES && room.waiting.size > 0) {
          room.paused = true;
          yield* post(group.id, null, {
            _tag: "Notice",
            level: "info",
            text: `The bots have sent ${room.botMessages} messages since your last one, so they've paused. Send a message to let them go on.`,
          });
        }
        yield* publish(group.id);
        const timer = setTimeout(() => fork(closeIdle(seat)), IDLE_CLOSE_MS);
        timer.unref();
        idleTimers.set(seat.threadId, timer);
        yield* settle(group.id);
      });

    const closeIdle = (seat: Seat) =>
      Effect.suspend(() => {
        if (!deps.claim(seat.threadId)) return Effect.void;
        return deps.close(seat.threadId).pipe(
          Effect.ensuring(Effect.sync(() => deps.release(seat.threadId))),
          // Anything that arrived meanwhile found the seat taken.
          Effect.andThen(settle(seat.groupId)),
        );
      });

    /** Something of the user's for these members: into the turn they're in, or a turn of their own. */
    const tell = (groupId: string, ids: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const group = yield* need(groupId);
        const room = roomOf(groupId);
        // Steer (Settings → Chat): members already in a turn see it right away.
        const steer = (yield* store.getSettings).midTurn === "steer";
        for (const id of ids) {
          const seat = db.seat(groupId, id);
          if (steer && seat && room.turns.has(id)) {
            const next = yield* unread(group, seat, true);
            if (next?.text && (yield* deps.steer(seat.threadId, next.text, next.files))) {
              db.setSeen(seat, next.last);
              if (next.fromUser) room.answering.add(id);
              room.waiting.delete(id);
              continue;
            }
          }
          room.waiting.set(id, "now");
        }
      });

    // ── members ────────────────────────────────────────────────────────────────
    const addMember = (groupId: string, bot: Bot, announce: boolean) =>
      Effect.gen(function* () {
        const group = db.get(groupId);
        if (!group) return;
        // Someone new catches up on the recent messages with its first turn.
        const seat = db.addSeat(groupId, bot.id, Math.max(0, group.lastSeq - 200));
        seats.set(seat.threadId, seat);
        if (announce)
          yield* post(
            groupId,
            null,
            { _tag: "MemberAdded", bot: { id: bot.id, name: bot.name } },
            { quiet: true },
          );
      });
    const removeMember = (groupId: string, botId: string) =>
      Effect.gen(function* () {
        const seat = db.seat(groupId, botId);
        if (!seat) return;
        const bot = yield* store.getBot(botId);
        yield* dropSeat(seat);
        yield* post(
          groupId,
          null,
          { _tag: "MemberRemoved", bot: { id: botId, name: bot?.name ?? "A bot" } },
          { quiet: true },
        );
      });
    const dropSeat = (seat: Seat) =>
      Effect.gen(function* () {
        const room = roomOf(seat.groupId);
        room.waiting.delete(seat.botId);
        room.turns.delete(seat.botId);
        room.answering.delete(seat.botId);
        clearTimeout(idleTimers.get(seat.threadId));
        idleTimers.delete(seat.threadId);
        yield* deps.interrupt(seat.threadId);
        yield* deps.close(seat.threadId);
        db.removeSeat(seat);
        seats.delete(seat.threadId);
        deps.forgetHub(seat.threadId);
      });

    const checked = (input: GroupInput) =>
      Effect.gen(function* () {
        const ids = [...new Set(input.memberIds)];
        const bots = yield* store.listBots;
        const chosen = ids.flatMap((id) => bots.find((b) => b.id === id) ?? []);
        if (chosen.length === 0)
          return yield* new GatewayError({ message: "Add at least one bot to the group." });
        if (chosen.length > MAX_GROUP_BOTS)
          return yield* new GatewayError({
            message: `A group chat can have up to ${MAX_GROUP_BOTS} bots.`,
          });
        return {
          bots: chosen,
          name: input.name.trim().slice(0, 60),
          description: input.description.trim().slice(0, 2000),
          avatar: input.avatar,
        };
      });

    return {
      /** The seat a thread is, if it is one. */
      seatOf: (threadId: string): Seat | undefined => seats.get(threadId),
      isGroup: (id: string): boolean => db.get(id) !== undefined,
      hasMessage: (groupId: string, itemId: string): boolean =>
        db.messageOf(groupId, itemId) !== null,
      need,

      feed: Stream.unwrap(
        Effect.gen(function* () {
          const sub = yield* PubSub.subscribe(hub);
          return Stream.concat(
            Stream.make<ReadonlyArray<GroupsEvent>>({
              _tag: "GroupsSnapshot",
              groups: db.list().map(live),
            }),
            Stream.fromSubscription(sub),
          );
        }),
      ),

      create: (input: GroupInput) =>
        Effect.gen(function* () {
          const { bots, ...fields } = yield* checked(input);
          const group = db.create(fields);
          for (const bot of bots) yield* addMember(group.id, bot, false);
          yield* publish(group.id);
          return live(db.get(group.id)!);
        }),

      update: (groupId: string, input: GroupInput) =>
        Effect.gen(function* () {
          const before = yield* need(groupId);
          const { bots, ...fields } = yield* checked(input);
          db.update(groupId, fields);
          if (fields.name !== before.name)
            yield* post(
              groupId,
              null,
              { _tag: "GroupRenamed", name: fields.name },
              { quiet: true },
            );
          for (const id of before.memberIds)
            if (!bots.some((b) => b.id === id)) yield* removeMember(groupId, id);
          for (const bot of bots)
            if (!before.memberIds.includes(bot.id)) yield* addMember(groupId, bot, true);
          yield* publish(groupId);
          return live(db.get(groupId)!);
        }),

      remove: (groupId: string) =>
        Effect.gen(function* () {
          yield* need(groupId);
          for (const seat of [...seats.values()].filter((s) => s.groupId === groupId))
            yield* dropSeat(seat);
          db.remove(groupId);
          rooms.delete(groupId);
          yield* attachments.removeThread(groupId);
          deps.forgetHub(groupId);
          yield* PubSub.publish(hub, { _tag: "GroupDeleted", groupId });
        }),

      /** A bot is about to be deleted: it leaves its groups first. */
      botLeaving: (botId: string) =>
        Effect.forEach(
          [...seats.values()].filter((s) => s.botId === botId),
          (s) => removeMember(s.groupId, botId).pipe(Effect.andThen(publish(s.groupId))),
          { discard: true },
        ),

      /**
       * A bot's message from another chat of its (the user asked it to say something here, or a
       * cron's news). The others read it as they would its answer to the whole group.
       */
      postAs: (groupId: string, bot: Bot, text: string) =>
        Effect.gen(function* () {
          const group = yield* need(groupId);
          const said = text.trim();
          if (!said) return yield* new GatewayError({ message: "Say what to post." });
          yield* post(
            groupId,
            bot.id,
            { _tag: "AssistantMessage", itemId: NodeCrypto.randomUUID(), text: said, posted: true },
            { preview: oneLine(said) },
          );
          const room = roomOf(groupId);
          room.botMessages++;
          if (!room.paused && room.botMessages < MAX_BOT_MESSAGES)
            queueReaders(room, readersOfBot(said, bot.id, yield* members(group), true));
          yield* publish(groupId);
          yield* settle(groupId);
        }),

      /** The user's message. */
      send: (
        groupId: string,
        text: string,
        uploads: ReadonlyArray<AttachmentUpload>,
        citations: ReadonlyArray<Citation>,
        id: string = NodeCrypto.randomUUID(),
      ) =>
        Effect.gen(function* () {
          const group = yield* need(groupId);
          const list = yield* members(group);
          if (list.length === 0)
            return yield* new GatewayError({ message: "Add a bot to this group first." });
          const files = uploads.length > 0 ? yield* attachments.save(groupId, uploads) : [];
          const words =
            text.trim() ||
            citations.find((c) => c.comment.trim())?.comment ||
            (files.length === 1 ? `File: ${files[0]!.name}` : `${files.length} attachments`);
          const room = roomOf(groupId);
          yield* post(
            groupId,
            null,
            {
              _tag: "UserMessage",
              itemId: id,
              text,
              ...(files.length > 0
                ? { attachments: files.map(({ path: _path, ...ref }) => ref) }
                : {}),
              ...(citations.length > 0 ? { citations } : {}),
            },
            { preview: oneLine(words) },
          );
          const said = [text, ...citations.map((c) => c.comment)].join("\n");
          const readers = readersOfUser(said, list);
          room.open = readers.open;
          room.botMessages = 0;
          room.paused = false;
          yield* tell(groupId, readers.now);
          yield* publish(groupId);
          yield* settle(groupId);
        }),

      /** The user reacts to a bot's message. `hearReactions` tells the bot. */
      react: (groupId: string, itemId: string, emoji: string | null) =>
        Effect.gen(function* () {
          yield* need(groupId);
          const message = db.messageOf(groupId, itemId);
          if (!message || message.fromUser)
            return yield* new NotFoundError({ entity: "message", id: itemId });
          yield* post(groupId, null, { _tag: "Reacted", itemId, emoji }, { quiet: true });
        }),

      /** The bots whose messages these are get to act on the reactions to them. */
      hearReactions: (groupId: string, itemIds: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const group = db.get(groupId);
          if (!group) return;
          const authors = new Set(itemIds.map((itemId) => db.authorOf(groupId, itemId)));
          const ids = group.memberIds.filter((id) => authors.has(id));
          const room = roomOf(groupId);
          room.botMessages = 0;
          room.paused = false;
          yield* tell(groupId, ids).pipe(Effect.ignore);
          yield* settle(groupId);
        }),

      /** A member reacts to the user's latest message, or to the one with `words` in it. */
      reactAs: (seat: Seat, emoji: string | null, words: string) =>
        Effect.gen(function* () {
          const message = db.latestFor(seat.groupId, seat.botId, words);
          if (!message) return null;
          const { itemId } = message;
          yield* post(
            seat.groupId,
            seat.botId,
            { _tag: "Reacted", itemId, emoji, bot: true },
            { quiet: true },
          );
          return message.text;
        }),

      /** Stop: every member's turn ends and nobody starts another until the user writes. */
      interrupt: (groupId: string) =>
        Effect.gen(function* () {
          yield* need(groupId);
          const room = roomOf(groupId);
          room.paused = true;
          room.waiting.clear();
          const running = [...room.turns.keys()];
          if (running.length === 0) return;
          yield* post(groupId, null, { _tag: "Notice", level: "info", text: "Stopped." });
          yield* Effect.forEach(
            running,
            (id) => {
              const seat = db.seat(groupId, id);
              return seat ? deps.interrupt(seat.threadId) : Effect.void;
            },
            { discard: true, concurrency: "unbounded" },
          );
        }),

      /** Something happened in a seat's turn: its cards show in the group, the rest is presence. */
      seatEvent: (seat: Seat, event: ThreadEvent): Effect.Effect<void> =>
        Effect.suspend(() => {
          switch (event._tag) {
            case "ToolCall":
              partials.delete(seat.threadId);
              return setTurn(seat, {
                phase: "working",
                tool: event.status === "running" ? { kind: event.kind, title: event.title } : null,
              });
            case "AssistantDelta": {
              const text = (partials.get(seat.threadId) ?? "") + event.text;
              partials.set(seat.threadId, text);
              return mayBeSilent(text)
                ? Effect.void
                : setTurn(seat, { phase: "typing", tool: null });
            }
            case "ApprovalRequested":
            case "SecretRequested":
              return post(seat.groupId, seat.botId, event).pipe(
                Effect.andThen(setTurn(seat, { phase: "waiting", tool: null })),
              );
            case "ApprovalResolved":
            case "SecretResolved":
              return post(seat.groupId, seat.botId, event, { quiet: true }).pipe(
                Effect.andThen(
                  roomOf(seat.groupId).turns.has(seat.botId)
                    ? setTurn(seat, { phase: "working", tool: null })
                    : Effect.void,
                ),
              );
            default:
              return Effect.void;
          }
        }),

      /** What a seat's session is told about its group (when it changes, the session restarts). */
      preamble: (seat: Seat, bot: Bot) =>
        Effect.gen(function* () {
          const group = db.get(seat.groupId);
          return group ? groupPreamble(group, memberOf(bot), yield* members(group)) : "";
        }),

      history: (groupId: string, beforeSeq: number, limit: number) =>
        Effect.gen(function* () {
          yield* need(groupId);
          const firstSeq = db.pageStart(groupId, beforeSeq, limit);
          return { events: db.eventsBetween(groupId, firstSeq, beforeSeq), firstSeq };
        }),
    };
  });
export type Rooms = Effect.Success<ReturnType<typeof makeRooms>>;
