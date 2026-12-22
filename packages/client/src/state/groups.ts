import type {
  Bot,
  Group,
  GroupInput,
  GroupsEvent,
  GroupTurn,
  ThreadStatus,
  ToolKind,
} from "@open-bot/contracts";
import { create } from "zustand";

import { markdownPreview } from "../lib/preview.ts";
import { platform } from "../platform.ts";
import { call } from "../rpc/gateway.ts";
import { setDraft } from "./drafts.ts";
import { PLAIN, wittyPhrase } from "./phrases.ts";
import { forgetThreadView } from "./threads.ts";
import { workForTool } from "./transcript.ts";

/**
 * Group chats: several bots and the user in one chat. A group's id is used like a
 * thread's everywhere (opening, sending, drafts, unread). Older gateways have no groups feed; then
 * `ready` stays false and the apps don't offer groups.
 */
export interface GroupsState {
  readonly ready: boolean;
  /** The gateway answered, even if only to say it has no groups: an unknown chat id is truly gone. */
  readonly settled: boolean;
  readonly groups: Readonly<Record<string, Group>>;
}

export function reduceGroups(state: GroupsState, event: GroupsEvent): GroupsState {
  switch (event._tag) {
    case "GroupsSnapshot":
      return {
        ready: true,
        settled: true,
        groups: Object.fromEntries(event.groups.map((g) => [g.id, g])),
      };
    case "GroupUpserted":
      return { ...state, groups: { ...state.groups, [event.group.id]: event.group } };
    case "GroupDeleted": {
      const { [event.groupId]: _gone, ...groups } = state.groups;
      return { ...state, groups };
    }
  }
}

export const useGroups = create<GroupsState>(() => ({
  ready: false,
  settled: false,
  groups: {},
}));
export const applyGroups = (event: GroupsEvent): void =>
  useGroups.setState((s) => reduceGroups(s, event));

/** The groups feed failed (an older gateway doesn't have it). */
export const groupsUnavailable = (): void => useGroups.setState({ settled: true });

type Bots = Readonly<Record<string, Pick<Bot, "name">>>;

/** "Alice", "Alice and Bob", "Alice, Bob and Carol", "Alice, Bob and 3 others". */
export const nameList = (names: ReadonlyArray<string>): string => {
  if (names.length <= 1) return names[0] ?? "";
  const shown = names.length <= 3 ? names : [...names.slice(0, 2), `${names.length - 2} others`];
  return `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
};

/** A group without a name goes by its members'. */
export const groupTitle = (group: Pick<Group, "name" | "memberIds">, bots: Bots): string =>
  group.name.trim() ||
  nameList(group.memberIds.flatMap((id) => bots[id]?.name ?? [])) ||
  "Group chat";

export const groupStatus = (group: Pick<Group, "turns">): ThreadStatus =>
  group.turns.some((t) => t.phase === "waiting")
    ? "waiting"
    : group.turns.length > 0
      ? "running"
      : "idle";

const are = (names: ReadonlyArray<string>, doing: string) =>
  `${nameList(names)} ${names.length === 1 ? "is" : "are"} ${doing}`;

/**
 * What the members are doing, as one line: "Alice is typing…", "Alice · Searching the web…",
 * "Alice and Bob are working · Carol is reading…". Empty when nobody's in a turn.
 * `step` (usePhraseStep) picks a witty line for one bot's work; without it, it's plain.
 */
export function presenceText(turns: ReadonlyArray<GroupTurn>, bots: Bots, step?: number): string {
  const names = (list: ReadonlyArray<GroupTurn>) => list.map((t) => bots[t.botId]?.name ?? "A bot");
  const waiting = turns.filter((t) => t.phase === "waiting");
  const busy = turns.filter((t) => t.phase === "working" || t.phase === "typing");
  const reading = turns.filter((t) => t.phase === "reading");
  const parts: string[] = [];
  if (waiting.length) parts.push(are(names(waiting), "waiting for you"));
  const one = busy.length === 1 ? busy[0] : undefined;
  const work = one?.tool
    ? workForTool({ kind: one.tool.kind as ToolKind, title: one.tool.title })
    : one?.phase === "working" && step !== undefined
      ? "thinking"
      : null;
  if (one && work)
    parts.push(
      `${names([one])[0]} · ${step === undefined ? PLAIN[work] : wittyPhrase(work, one.botId, step)}`,
    );
  else if (busy.length)
    parts.push(are(names(busy), busy.every((t) => t.phase === "typing") ? "typing" : "working"));
  if (reading.length) parts.push(are(names(reading), "reading"));
  if (!parts.length) return "";
  // Waiting isn't progress: no dots after it.
  return `${parts.join(" · ")}${busy.length || reading.length ? "…" : ""}`;
}

/** The roster row's second line: what's happening, else the last message and who said it. */
export function groupLine(
  group: Group,
  bots: Bots,
  step?: number,
): { readonly text: string; readonly tone: "normal" | "attention" } {
  // Reading alone isn't news: most of it ends in silence.
  const shown = group.turns.filter((t) => t.phase !== "reading");
  if (shown.length)
    return {
      text: presenceText(shown, bots, step),
      tone: shown.some((t) => t.phase === "waiting") ? "attention" : "normal",
    };
  const said = markdownPreview(group.lastMessagePreview);
  if (!said) return { text: "No messages yet", tone: "normal" };
  const speaker = group.lastSpeakerId ? bots[group.lastSpeakerId]?.name : undefined;
  return { text: speaker ? `${speaker}: ${said}` : said, tone: "normal" };
}

export const groupInput = (group: Group): GroupInput => ({
  name: group.name,
  description: group.description,
  avatar: group.avatar,
  memberIds: group.memberIds,
});

const keep = (group: Group) =>
  useGroups.setState((s) => ({ groups: { ...s.groups, [group.id]: group } }));

/** Creates a group and opens it. */
export async function createGroup(input: GroupInput): Promise<Group> {
  const group = await call((c) => c["groups.create"]({ input }));
  keep(group);
  platform().openThread(group.id);
  return group;
}

export async function updateGroup(group: Group, patch: Partial<GroupInput>): Promise<Group> {
  const next = await call((c) =>
    c["groups.update"]({ groupId: group.id, input: { ...groupInput(group), ...patch } }),
  );
  keep(next);
  return next;
}

export async function deleteGroup(groupId: string): Promise<void> {
  await call((c) => c["groups.delete"]({ groupId }));
  const open = platform().currentThreadId() === groupId;
  if (open) platform().openHome();
  forgetThreadView(groupId);
  setDraft(groupId, "");
  useGroups.setState((s) => reduceGroups(s, { _tag: "GroupDeleted", groupId }));
}
