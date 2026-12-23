import type { Avatar } from "@open-bot/contracts";
import { NAME_COLORS } from "@open-bot/client/avatar";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { toast } from "@open-bot/client/state/toast";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";

/** A bot's name in its own color. */
export const nameColor = (avatar: Avatar | undefined): string => {
  const ink = avatar ? NAME_COLORS[avatar.color] : null;
  return ink ? `light-dark(${ink.light}, ${ink.dark})` : "var(--ink-60)";
};

/** A bot named in a message: its avatar and name in its color, opening its chat. */
export function Mention({ id, text }: { id: string | null; text: string }) {
  const bot = useActivity((s) => (id ? s.bots[id] : undefined));
  if (!bot) return <span className="font-medium">{text}</span>;
  return (
    <span
      role="button"
      tabIndex={0}
      title={`Open ${bot.name}'s chat`}
      onClick={() => void openBot(bot.id).catch((e: unknown) => toast(errorText(e)))}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        void openBot(bot.id).catch((err: unknown) => toast(errorText(err)));
      }}
      className="mention"
      // On your own bubble (dark in both themes) the light theme's ink would be too dark.
      style={{
        ["--mention" as string]: nameColor(bot.avatar),
        ["--mention-dark" as string]: NAME_COLORS[bot.avatar.color]?.dark ?? "inherit",
      }}
    >
      <BlobAvatar avatar={bot.avatar} size={16} state="still" seed={bot.id} />
      {bot.name}
    </span>
  );
}
