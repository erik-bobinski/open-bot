import { NAME_COLORS } from "@open-bot/client/avatar";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { toast } from "@open-bot/client/state/toast";
import { Text as Span, View } from "react-native";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { useNameColor } from "../../theme.ts";

/**
 * A bot named inside a message's text, in its color; a tap opens its chat. With `avatar` its picture
 * takes the place of the @, like web's, which needs text that can hold one (SelectableText's `rich`).
 */
export function Mention({
  id,
  text,
  onBubble = false,
  avatar = false,
}: {
  id: string | null;
  text: string;
  /** In your own bubble, which is dark in both themes. */
  onBubble?: boolean;
  avatar?: boolean;
}) {
  const bot = useActivity((s) => (id ? s.bots[id] : undefined));
  const nameColor = useNameColor();
  if (!bot) return <Span className="font-medium">{text}</Span>;
  const color = onBubble ? NAME_COLORS[bot.avatar.color]?.dark : nameColor(bot.avatar);
  return (
    <Span
      className="font-medium"
      style={color ? { color } : undefined}
      accessibilityRole="link"
      accessibilityLabel={bot.name}
      suppressHighlighting
      onPress={() => void openBot(bot.id).catch((e: unknown) => toast(errorText(e)))}
    >
      {avatar ? (
        <>
          <View style={{ width: 20, height: 16, transform: [{ translateY: 3 }] }}>
            <BlobAvatar avatar={bot.avatar} size={16} state="still" seed={bot.id} />
          </View>
          {/* A word joiner: the picture never stays behind at the end of a line. */}
          {`\u2060${bot.name}`}
        </>
      ) : (
        text
      )}
    </Span>
  );
}
