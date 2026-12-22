import type { ReactNode } from "react";
import {
  Platform,
  Text as RNText,
  TextInput,
  type StyleProp,
  type TextProps,
  type TextStyle,
} from "react-native";

import { cx } from "../../components/ui.tsx";

const SIZE = /(?:^|\s)text-\[\d/;
const COLOR = /(?:^|\s)text-(?!\[\d|center|left|right|justify)[a-z[#]/;

/**
 * ui.tsx's Text, but the 15px / ink defaults only apply when the caller didn't set a size or
 * colour: class conflicts resolve by stylesheet order, not className order, so a default
 * `text-[15px]` beats `text-[13px]` and `text-ink` beats `text-bubble-user-fg`.
 */
export function Text({ className = "", ...props }: TextProps & { className?: string }) {
  return (
    <RNText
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
 */
export function SelectableText({
  className = "",
  style,
  children,
  accessibilityRole,
}: {
  className?: string;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  accessibilityRole?: "header";
}) {
  const classes = cx(
    !SIZE.test(className) && "text-[15px]",
    !COLOR.test(className) && "text-ink",
    className,
  );
  if (Platform.OS !== "ios") {
    return (
      <RNText selectable className={classes} style={style} accessibilityRole={accessibilityRole}>
        {children}
      </RNText>
    );
  }
  return (
    <TextInput
      editable={false}
      multiline
      scrollEnabled={false}
      dataDetectorTypes="link"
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
