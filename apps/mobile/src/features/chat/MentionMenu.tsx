import type { Bot } from "@open-bot/contracts";
import { mentionToken, type MentionToken } from "@open-bot/client/lib/mentionToken";
import { UsersRound } from "lucide-react-native";
import { useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { Icon } from "../../components/ui.tsx";
import { Text } from "./Text.tsx";

interface Selection {
  readonly start: number;
  readonly end: number;
}

interface Choice {
  readonly id: string;
  /** What goes after the @. */
  readonly name: string;
  readonly bot?: Bot;
  /** Not in the group: sending offers to add it. */
  readonly outside: boolean;
}

export interface MentionMenuState {
  readonly choices: ReadonlyArray<Choice>;
  readonly pick: (choice: Choice) => void;
  /** For the text field. */
  readonly onSelection: (selection: Selection) => void;
  readonly onFocused: (focused: boolean) => void;
  /** Where the field has to put the caret, right after a pick; otherwise it's the user's. */
  readonly caret: Selection | undefined;
}

/**
 * The @ menu over a group's composer: typing @ lists its bots, everyone, and bots it could add.
 * What's being typed is worked out from the text and the caret together, because iOS and Android
 * report a keystroke's two changes in a different order.
 */
export function useMentionMenu(
  text: string,
  who: { readonly members: ReadonlyArray<Bot>; readonly others: ReadonlyArray<Bot> } | undefined,
  setText: (text: string) => void,
): MentionMenuState {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState<Selection | undefined>(undefined);
  /** The mention just picked: nothing more to offer for it ("@Research" isn't "@Research Bot"). */
  const [picked, setPicked] = useState<MentionToken | null>(null);

  const typed =
    who && focused && selection && selection.start === selection.end
      ? mentionToken(text, selection.start)
      : null;
  const token =
    typed && (typed.start !== picked?.start || typed.query !== picked.query) ? typed : null;

  const choices: Choice[] = [];
  if (token && who) {
    const q = token.query.toLowerCase();
    const fits = (name: string) => {
      const n = name.toLowerCase();
      return n !== q && (n.startsWith(q) || n.split(/\s+/).some((word) => word.startsWith(q)));
    };
    if (who.members.length > 1 && fits("everyone"))
      choices.push({ id: "everyone", name: "everyone", outside: false });
    for (const bot of who.members)
      if (fits(bot.name)) choices.push({ id: bot.id, name: bot.name, bot, outside: false });
    for (const bot of who.others)
      if (fits(bot.name)) choices.push({ id: bot.id, name: bot.name, bot, outside: true });
  }

  return {
    choices,
    pick: (choice) => {
      if (!token) return;
      const before = `${text.slice(0, token.start)}@${choice.name} `;
      const at = { start: before.length, end: before.length };
      setText(before + text.slice(token.start + 1 + token.query.length).replace(/^ /, ""));
      setPicked({ start: token.start, query: `${choice.name} ` });
      setSelection(at);
      setCaret(at);
    },
    onSelection: (next) => {
      setSelection(next);
      // The caret has moved on: keeping ours would pull it back.
      setCaret(undefined);
    },
    onFocused: setFocused,
    caret,
  };
}

export function MentionMenu({ menu }: { menu: MentionMenuState }) {
  if (!menu.choices.length) return null;
  const firstOutside = menu.choices.findIndex((c) => c.outside);
  return (
    <Animated.View
      entering={FadeIn.duration(120)}
      exiting={FadeOut.duration(100)}
      accessibilityLabel="Mention"
      // In a browser a press would take the focus (and with it this menu) from the composer.
      {...(Platform.OS === "web"
        ? { onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault() }
        : {})}
      className="absolute bottom-full left-[30px] z-20 mb-1 w-[300px] max-w-full rounded-2xl border-[0.5px] border-line-strong bg-elevated shadow-lg"
    >
      <ScrollView
        // The composer keeps the focus and its keyboard.
        keyboardShouldPersistTaps="always"
        className="max-h-[272px]"
        contentContainerClassName="p-1.5"
      >
        {menu.choices.map((choice, i) => (
          <View key={choice.id}>
            {i === firstOutside ? (
              <Text className="px-2.5 pt-2 pb-1 text-[13px] leading-[18px] text-ink-40">
                Not in this chat
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                choice.bot
                  ? `Mention ${choice.name}${choice.outside ? ", not in this chat" : ""}`
                  : "Mention everyone"
              }
              onPress={() => menu.pick(choice)}
              className="h-11 flex-row items-center gap-2.5 rounded-[10px] px-2.5 active:bg-pressed"
            >
              {choice.bot ? (
                <BlobAvatar avatar={choice.bot.avatar} size={24} state="idle" seed={choice.id} />
              ) : (
                <View className="size-6 items-center justify-center">
                  <Icon icon={UsersRound} size={18} strokeWidth={1.5} />
                </View>
              )}
              <Text className="min-w-0 flex-1 text-[15px]" numberOfLines={1}>
                {choice.bot ? choice.name : "Everyone"}
              </Text>
              {choice.outside ? <Text className="text-[14px] text-ink-40">Add</Text> : null}
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </Animated.View>
  );
}
