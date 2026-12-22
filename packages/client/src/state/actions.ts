import type { Bot, BotInput } from "@open-bot/contracts";

import { AVATAR_COLORS } from "../avatar.ts";
import { inputFromBot } from "../botForm.ts";
import { call } from "../rpc/gateway.ts";
import { latestThreadOfBot, useActivity } from "./activity.ts";
import { setDraft } from "./drafts.ts";
import { forgetBotStash } from "./stash.ts";
import { useGroups } from "./groups.ts";
import { rosterRows, usePinned, type RosterRow } from "./roster.ts";
import { toast } from "./toast.ts";
import { forgetThreadView, useThreadViews } from "./threads.ts";
import { platform } from "../platform.ts";

const openThread = (id: string) => platform().openThread(id);
const openHome = () => platform().openHome();
const currentThreadId = () => platform().currentThreadId();

/** Starts a fresh conversation with a bot and opens it. */
export async function createThread(botId: string): Promise<void> {
  const thread = await call((c) => c["threads.create"]({ botId, title: null }));
  // The activity feed upserts it too; make it visible immediately.
  useActivity.setState((s) => ({ threads: { ...s.threads, [thread.id]: thread } }));
  openThread(thread.id);
}

/** One continuous chat per bot: open its latest conversation, or start one. */
export async function openBot(botId: string): Promise<void> {
  const latest = latestThreadOfBot(useActivity.getState().threads, botId);
  if (latest) openThread(latest.id);
  else await createThread(botId);
}

/** Opens what a roster row stands for: the bot's chat, or the group. */
export async function openRow(row: RosterRow): Promise<void> {
  if (row.group) openThread(row.id);
  else await openBot(row.id);
}

/** The roster as it's shown, for "next chat" and Ctrl+1…9. */
export const currentRows = (): RosterRow[] => {
  const { bots, threads } = useActivity.getState();
  return rosterRows(
    Object.values(bots),
    Object.values(threads),
    Object.values(useGroups.getState().groups),
    usePinned.getState().ids,
  );
};

export async function deleteThread(threadId: string): Promise<void> {
  const thread = useActivity.getState().threads[threadId];
  await call((c) => c["threads.delete"]({ threadId }));
  forgetThreadView(threadId);
  setDraft(threadId, "");
  useActivity.setState((s) => {
    const { [threadId]: _gone, ...threads } = s.threads;
    return { threads };
  });
  if (currentThreadId() !== threadId) return;
  if (!thread) return openHome();
  const next = latestThreadOfBot(useActivity.getState().threads, thread.botId);
  if (next) openThread(next.id);
  else await createThread(thread.botId);
}

export async function createBot(input: BotInput): Promise<Bot> {
  const bot = await call((c) => c["bots.create"]({ input }));
  useActivity.setState((s) => ({ bots: { ...s.bots, [bot.id]: bot } }));
  await createThread(bot.id);
  return bot;
}

/**
 * "Create a copy": a new bot with the same settings and instructions, a fresh colour,
 * and its own copy of the bot's notes (Knowledge → Rules). Its chats aren't copied.
 */
export async function duplicateBot(bot: Bot): Promise<Bot> {
  const taken = Object.values(useActivity.getState().bots).map((b) => b.avatar);
  const color = AVATAR_COLORS.find((c) => !taken.some((a) => a.color === c)) ?? bot.avatar.color;
  const name = `${bot.name} copy`.slice(0, 40);
  const copy = await createBot({ ...inputFromBot(bot), name, avatar: { ...bot.avatar, color } });
  const notes = await call((c) => c["memory.list"]({ botId: bot.id })).catch(() => []);
  for (const note of [...notes].reverse())
    if (note.botId !== null)
      await call((c) => c["memory.save"]({ botId: copy.id, body: note.body, shared: false })).catch(
        () => undefined,
      );
  return copy;
}

/** Your reaction to a bot's message; the one it has already takes it back. */
export async function react(threadId: string, itemId: string, emoji: string): Promise<void> {
  const mine = useThreadViews.getState()[threadId]?.reactions[itemId]?.user;
  try {
    await call((c) =>
      c["threads.react"]({ threadId, itemId, emoji: mine === emoji ? null : emoji }),
    );
  } catch (error) {
    toast(errorText(error));
  }
}

export async function updateBot(botId: string, input: BotInput): Promise<Bot> {
  const bot = await call((c) => c["bots.update"]({ botId, input }));
  useActivity.setState((s) => ({ bots: { ...s.bots, [bot.id]: bot } }));
  return bot;
}

export async function deleteBot(botId: string): Promise<void> {
  const { threads } = useActivity.getState();
  const ordered = currentRows();
  const index = ordered.findIndex((row) => row.id === botId);
  const next = ordered[index + 1] ?? ordered[index - 1];
  await call((c) => c["bots.delete"]({ botId }));
  forgetBotStash(botId);
  const current = currentThreadId();
  for (const t of Object.values(threads)) {
    if (t.botId !== botId) continue;
    forgetThreadView(t.id);
    setDraft(t.id, "");
  }
  useActivity.setState((s) => {
    const { [botId]: _gone, ...bots } = s.bots;
    const rest = Object.fromEntries(Object.entries(s.threads).filter(([, t]) => t.botId !== botId));
    return { bots, threads: rest };
  });
  if (current && threads[current]?.botId === botId) {
    if (!next || (next.bot && !useActivity.getState().bots[next.id])) {
      openHome();
      return;
    }
    try {
      await openRow(next);
    } catch (error) {
      if (currentThreadId() === current) openHome();
      toast(errorText(error));
    }
  }
}

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Replace a bot's own desktop with a copy of another bot's, or with an empty one (null). */
export async function replaceDesktop(botId: string, fromBotId: string | null): Promise<void> {
  await call((c) =>
    fromBotId === null ? c["desktops.reset"]({ botId }) : c["desktops.copy"]({ botId, fromBotId }),
  );
}
