import type { ReactNode } from "react";
import {
  Platform,
  Pressable,
  Text as RNText,
  TextInput,
  type StyleProp,
  type TextProps,
  type TextStyle,
} from "react-native";

import { cx, TEXT_GROWS } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";

const SIZE = /(?:^|\s)text-\[\d/;
const COLOR = /(?:^|\s)text-(?!\[\d|center|left|right|justify)[a-z[#]/;

/**
 * ui.tsx's Text, but the 15px / ink defaults only apply when the caller didn't set a size or
 * colour: class conflicts resolve by stylesheet order, not className order, so a default
 * `text-[15px]` beats `text-[14px]` and `text-ink` beats `text-bubble-user-fg`.
 */
export function Text({ className = "", ...props }: TextProps & { className?: string }) {
  return (
    <RNText
      maxFontSizeMultiplier={TEXT_GROWS}
      className={cx(
        !SIZE.test(className) && "text-[15px]",
        !COLOR.test(className) && "text-ink",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Text you can select the way iOS does natively: long-press for handles and the magnifier, drag
 * to pick any range, then Copy / Look Up / Translate / Share. RN's `selectable` Text on iOS only
 * offers Copy for the whole paragraph, so on iOS this is a read-only, non-scrolling UITextView
 * (a TextInput that can't be edited) sized to its text; nested Text runs keep their styles.
 * Bare URLs stay tappable through the text view's own link detection. Android's selectable
 * Text already does range selection, and so does the web.
 *
 * `rich`: the text has things to tap or pictures in it, which that text view can't. It's a plain
 * selectable Text then; copying a part goes through the message's Quote a part.
 *
 * `onHold`: what holding `rich` text does on iOS instead of its Copy, which takes the lot and
 * leaves a stray character for every picture.
 */
export function SelectableText({
  className = "",
  style,
  children,
  accessibilityRole,
  rich = false,
  onHold,
  linkColor,
}: {
  className?: string;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  accessibilityRole?: "header";
  rich?: boolean;
  onHold?: (() => void) | undefined;
  /** What it's on isn't the pane or a bot's bubble: its links' color, on iOS. */
  linkColor?: string | undefined;
}) {
  const colors = useColors();
  const classes = cx(
    !SIZE.test(className) && "text-[15px]",
    !COLOR.test(className) && "text-ink",
    className,
  );
  if (rich || Platform.OS !== "ios") {
    const text = (
      <RNText
        selectable={!onHold}
        className={classes}
        style={style}
        accessibilityRole={accessibilityRole}
      >
        {children}
      </RNText>
    );
    if (!onHold) return text;
    // Around the text: on it, VoiceOver calls every word of it a link.
    return (
      <Pressable accessible={false} onLongPress={onHold}>
        {text}
      </Pressable>
    );
  }
  return (
    <TextInput
      editable={false}
      multiline
      scrollEnabled={false}
      dataDetectorTypes="link"
      // The view's tint: the links it finds are in it, whatever their run's color.
      selectionColor={linkColor ?? colors.link}
      className={classes}
      style={[style, { padding: 0, paddingTop: 0 }]}
      {...(accessibilityRole ? { accessibilityRole } : {})}
    >
      <RNText className={classes} style={style}>
        {children}
      </RNText>
    </TextInput>
  );
}
