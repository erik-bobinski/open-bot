import { NAME_COLORS } from "@open-bot/client/avatar";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { toast } from "@open-bot/client/state/toast";
import { Text as Span } from "react-native";

import { useNameColor } from "../../theme.ts";

/**
 * An @mention inside a message's text, in the bot's color; a tap opens its chat. Web shows the
 * bot's avatar instead of the @, which selectable native text can't hold.
 */
export function Mention({
  id,
  text,
  onBubble = false,
}: {
  id: string | null;
  text: string;
  /** In your own bubble, which is dark in both themes. */
  onBubble?: boolean;
}) {
  const bot = useActivity((s) => (id ? s.bots[id] : undefined));
  const nameColor = useNameColor();
  if (!bot) return <Span className="font-medium">{text}</Span>;
  const color = onBubble ? NAME_COLORS[bot.avatar.color]?.dark : nameColor(bot.avatar);
  return (
    <Span
      className="font-medium"
      style={color ? { color } : undefined}
      suppressHighlighting
      onPress={() => void openBot(bot.id).catch((e: unknown) => toast(errorText(e)))}
    >
      {text}
    </Span>
  );
}
