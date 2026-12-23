import { useActivity, type ActivityState } from "./activity.ts";
import { useGroups, type GroupsState } from "./groups.ts";

/**
 * Changes whenever something was said or done in the bot's chats (or the group's), so a list made
 * from them knows to load again. A bot at work counts once, not with every step it takes.
 */
export const chatNews = (
  id: string,
  { threads }: Pick<ActivityState, "threads">,
  { groups }: Pick<GroupsState, "groups">,
): string => {
  const group = groups[id];
  if (group) return `${group.lastVisibleSeq}`;
  return Object.values(threads)
    .filter((thread) => thread.botId === id)
    .map((t) => `${t.id}:${t.status === "running" ? "running" : t.lastSeq}`)
    .sort()
    .join();
};

export const useChatNews = (id: string): string => {
  const groups = useGroups();
  return useActivity((activity) => chatNews(id, activity, groups));
};
