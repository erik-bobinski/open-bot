import { isValidElement, type ReactNode } from "react";
import { Linking, Platform, Text as RNText, TextInput, type TextProps } from "react-native";

import { cx, TEXT_GROWS } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { linkParts } from "./links.ts";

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

/** A message's own text: it grows with the phone's text size all the way. */
export function MessageText({ className = "", ...props }: TextProps & { className?: string }) {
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

/** What someone typed, inside a text: the addresses in it open with a tap. */
export function LinkedText({ text, onHold }: { text: string; onHold: () => void }) {
  return linkParts(text).map((part, i) =>
    part.url ? (
      <RNText
        key={i}
        accessibilityRole="link"
        style={{ textDecorationLine: "underline" }}
        onPress={() => void Linking.openURL(part.url!).catch(() => {})}
        onLongPress={onHold}
      >
        {part.text}
      </RNText>
    ) : (
      part.text
    ),
  );
}

/** The words in runs of text, as a text view has them. */
const words = (node: ReactNode): string =>
  typeof node === "string" || typeof node === "number"
    ? String(node)
    : Array.isArray(node)
      ? node.map(words).join("")
      : isValidElement<{ children?: ReactNode }>(node)
        ? words(node.props.children)
        : "";

/**
 * Text you can select the way iOS does natively: long-press for handles and the magnifier, drag
 * to pick any range, then Copy / Look Up / Translate / Share. RN's `selectable` Text on iOS only
 * offers Copy for the whole paragraph, so on iOS this is a read-only, non-scrolling UITextView
 * (a TextInput that can't be edited) sized to its text; nested Text runs keep their styles.
 * Bare URLs stay tappable through the text view's own link detection, but nothing else in it can be
 * tapped, and it can't hold pictures. Android's selectable Text already does range selection, and so
 * does the web.
 */
export function SelectableText({
  className = "",
  children,
  onSelect,
}: {
  className?: string;
  children: ReactNode;
  /** On iOS: what's selected now. */
  onSelect?: ((selected: string) => void) | undefined;
}) {
  const colors = useColors();
  if (Platform.OS !== "ios")
    return (
      <MessageText selectable className={className}>
        {children}
      </MessageText>
    );
  return (
    <TextInput
      editable={false}
      multiline
      scrollEnabled={false}
      dataDetectorTypes="link"
      // The view's tint: the links it finds are in it, whatever their run's color.
      selectionColor={colors.link}
      onSelectionChange={
        onSelect &&
        ((e) => {
          const { start, end } = e.nativeEvent.selection;
          onSelect(words(children).slice(start, end));
        })
      }
      className={className}
      style={{ padding: 0, paddingTop: 0 }}
    >
      <MessageText className={className}>{children}</MessageText>
    </TextInput>
  );
}
