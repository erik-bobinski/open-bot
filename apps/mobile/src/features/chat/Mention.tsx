import { NAME_COLORS } from "@open-bot/client/avatar";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { toast } from "@open-bot/client/state/toast";
import { Platform, Text as Span, useWindowDimensions, View } from "react-native";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { useNameColor } from "../../theme.ts";
import { PICTURE } from "./columns.ts";

/** The picture at the usual text size; it grows along with the text. PICTURE is with its gap. */
const SIZE = 16;
/** Down from where the line puts it to the middle of the letters: iOS already sets it lower. */
const LOWER = Platform.OS === "ios" ? 1 : 3;

/**
 * A bot named inside a message's text, in its color; a tap opens its chat. With `avatar` its picture
 * takes the place of the @, like web's, which needs text that can hold one (SelectableText's `rich`).
 */
export function Mention({
  id,
  text,
  onBubble = false,
  avatar = false,
  onHold,
}: {
  id: string | null;
  text: string;
  /** In your own bubble, which is dark in both themes. */
  onBubble?: boolean;
  avatar?: boolean;
  /** Holding it does what holding the text around it does. */
  onHold?: (() => void) | undefined;
}) {
  const bot = useActivity((s) => (id ? s.bots[id] : undefined));
  const nameColor = useNameColor();
  const { fontScale } = useWindowDimensions();
  if (!bot) return <Span className="font-medium">{text}</Span>;
  const color = onBubble ? NAME_COLORS[bot.avatar.color]?.dark : nameColor(bot.avatar);
  return (
    <Span
      className="font-medium"
      style={color ? { color } : undefined}
      accessibilityRole="link"
      accessibilityLabel={bot.name}
      suppressHighlighting
      onLongPress={onHold}
      onPress={() => void openBot(bot.id).catch((e: unknown) => toast(errorText(e)))}
    >
      {avatar ? (
        <>
          <View
            style={{
              width: PICTURE * fontScale,
              height: SIZE * fontScale,
              transform: [{ translateY: LOWER * fontScale }],
            }}
          >
            <BlobAvatar avatar={bot.avatar} size={SIZE * fontScale} state="still" seed={bot.id} />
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
