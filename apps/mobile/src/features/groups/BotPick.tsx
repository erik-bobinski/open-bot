import type { Bot } from "@open-bot/contracts";
import { Check } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { cx, Icon, Text } from "../../components/ui.tsx";

/** The first line of a bot's instructions: what it's for, in lists. */
export const aboutBot = (bot: Bot): string => bot.instructions.trim().split("\n")[0] ?? "";

/** A bot with its first line of instructions, to pick from a list. */
export function BotLine({
  bot,
  size = 32,
  children,
}: {
  bot: Bot;
  size?: number;
  children?: ReactNode;
}) {
  const about = aboutBot(bot);
  return (
    <>
      <BlobAvatar avatar={bot.avatar} size={size} state="idle" seed={bot.id} />
      <View className="min-w-0 flex-1">
        <Text className="text-[15px] leading-5" numberOfLines={1}>
          {bot.name}
        </Text>
        {about ? (
          <Text className="text-[14px] leading-[19px] text-ink-60" numberOfLines={1}>
            {about}
          </Text>
        ) : null}
      </View>
      {children}
    </>
  );
}

export function PickRow({
  bot,
  picked,
  disabled,
  onToggle,
}: {
  bot: Bot;
  picked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: picked, disabled }}
      accessibilityLabel={bot.name}
      disabled={disabled}
      onPress={onToggle}
      className={cx(
        "min-h-[52px] flex-row items-center gap-3 rounded-xl px-2.5 py-1.5 active:bg-pressed",
        disabled && "opacity-40",
      )}
    >
      <BotLine bot={bot}>
        <View
          className={cx(
            "size-[22px] shrink-0 items-center justify-center rounded-full",
            picked ? "bg-accent" : "border-[1.5px] border-ink-30",
          )}
        >
          {picked ? <Icon icon={Check} size={13} color="#ffffff" strokeWidth={2.5} /> : null}
        </View>
      </BotLine>
    </Pressable>
  );
}
