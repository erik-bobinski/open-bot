/** What a message can be reacted with, by you or a bot. */
export const REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "👎"] as const;
/** The one `emoji` is, however it's written (❤ without its variation selector, 👍🏽 with a skin tone). */
export const reactionFor = (emoji: string): (typeof REACTIONS)[number] | null => {
  const plain = (s: string) => s.trim().replace(/[\uFE0F\u{1F3FB}-\u{1F3FF}]/gu, "");
  return REACTIONS.find((r) => plain(r) === plain(emoji)) ?? null;
};
