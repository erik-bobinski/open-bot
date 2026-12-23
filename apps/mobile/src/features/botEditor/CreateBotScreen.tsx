import type { BotInput } from "@open-bot/contracts";
import { cleanInput, inputValid, newBotInput } from "@open-bot/client/botForm";
import { catalogApp } from "@open-bot/client/apps";
import {
  applyTemplate,
  BOT_TEMPLATES,
  kickoffTemplate,
  type BotTemplate,
} from "@open-bot/client/templates";
import { createBot, errorText, replaceDesktop } from "@open-bot/client/state/actions";
import { toast } from "@open-bot/client/state/toast";
import { useActivity } from "@open-bot/client/state/activity";
import { useConnection } from "@open-bot/client/state/connection";
import { useNavigation } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { BAR_TEXT_GROWS, cx, Field, Spinner, Text, TextField } from "../../components/ui.tsx";
import { AvatarPicker, RuntimeFields } from "./BotForm.tsx";

/**
 * Web's CreateBotDialog as an iOS sheet: Cancel / "Create bot" / Create in the header. Creating
 * opens the new bot's chat (the shared openThread pops this sheet and pushes the chat).
 */
export function CreateBotScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const defaultCwd = useConnection((s) => s.serverInfo?.defaultCwd ?? "~");
  const [form, setForm] = useState<BotInput>(() =>
    newBotInput(defaultCwd, Object.values(useActivity.getState().bots)),
  );
  const [saving, setSaving] = useState(false);
  // Which bot's desktop the new one starts as a copy of (null = empty).
  const [desktopFrom, setDesktopFrom] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bot templates: a ready-made teammate, kicked off with its first message.
  const [template, setTemplate] = useState<BotTemplate | null>(null);
  const blank = useState(() => form)[0];
  const pick = (t: BotTemplate | null) => {
    setTemplate(t);
    setForm((f) =>
      t
        ? applyTemplate(f, t)
        : {
            ...f,
            name: blank.name,
            avatar: blank.avatar,
            instructions: "",
            runtimeMode: blank.runtimeMode,
          },
    );
  };
  const set = <K extends keyof BotInput>(key: K, value: BotInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const close = () => navigation.goBack();
  const valid = inputValid(form);
  const hop = useHopOnChange(`${form.avatar.shape}:${form.avatar.color}`);

  const submit = async () => {
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const bot = await createBot(cleanInput(form));
      if (template)
        await kickoffTemplate(bot.id, template).catch((err: unknown) =>
          toast(`Created, but its first message didn't send: ${errorText(err)}`),
        );
      if (desktopFrom && form.computerUse && form.computerDesktop === "own") {
        try {
          await replaceDesktop(bot.id, desktopFrom);
        } catch (err) {
          // The bot exists; only the copy failed. Say so, but don't block.
          toast(`Created, but its desktop couldn't be copied: ${errorText(err)}`);
        }
      }
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  return (
    <View className="flex-1 bg-panel">
      <View className="h-14 flex-row items-center px-2">
        <Pressable
          accessibilityRole="button"
          onPress={close}
          className="h-10 min-w-[72px] justify-center rounded-xl px-2.5 active:bg-pressed"
        >
          <Text className="text-[16px]" maxFontSizeMultiplier={BAR_TEXT_GROWS}>
            Cancel
          </Text>
        </Pressable>
        <Text
          className="flex-1 text-center text-[17px] font-medium"
          numberOfLines={1}
          maxFontSizeMultiplier={BAR_TEXT_GROWS}
        >
          Create bot
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Create"
          accessibilityState={{ disabled: !valid || saving, busy: saving }}
          disabled={!valid || saving}
          onPress={() => void submit()}
          className="h-10 min-w-[72px] items-end justify-center rounded-xl px-2.5 active:bg-pressed"
        >
          {saving ? (
            <Spinner />
          ) : (
            <Text
              className={cx("text-[16px] font-semibold", !valid && "text-ink-30")}
              maxFontSizeMultiplier={BAR_TEXT_GROWS}
            >
              {template ? "Start" : "Create"}
            </Text>
          )}
        </Pressable>
      </View>
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentContainerClassName="gap-4 px-5 pt-1"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {error ? (
          <Text
            accessibilityRole="alert"
            className="rounded-xl bg-red-soft px-3.5 py-2.5 text-[15px] text-red"
          >
            {error}
          </Text>
        ) : null}
        <View>
          <Text className="mb-2 px-0.5 text-[14px] text-ink-60">Start from a template</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="-mx-5"
            contentContainerClassName="gap-2 px-5"
          >
            {BOT_TEMPLATES.map((t) => {
              const on = template?.id === t.id;
              return (
                <Pressable
                  key={t.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${t.name}: ${t.tagline}`}
                  onPress={() => pick(on ? null : t)}
                  className={cx(
                    "w-[140px] gap-1.5 rounded-2xl border p-3",
                    on ? "border-ink-30 bg-selected" : "border-ink-10 bg-card active:bg-pressed",
                  )}
                >
                  <BlobAvatar avatar={t.avatar} size={30} state="idle" seed={t.id} />
                  <Text className="text-[15px] font-medium">{t.name}</Text>
                  <Text className="text-[13px] leading-[18px] text-ink-60" numberOfLines={3}>
                    {t.tagline}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          {template ? (
            <Text className="mt-2 px-0.5 text-[14px] leading-[20px] text-ink-60">
              It starts by asking you a couple of questions, then sets up its own crons.
              {template.apps?.length
                ? ` Works best with ${template.apps.map((id) => catalogApp(id)?.name ?? id).join(" and ")} (Settings → Connect apps).`
                : ""}
            </Text>
          ) : null}
        </View>
        <View className="items-center pt-1">
          <View className="size-[96px] items-center justify-center">
            <BlobAvatar avatar={form.avatar} size={80} state="idle" seed="new" hopping={hop} />
          </View>
        </View>
        <AvatarPicker value={form.avatar} onChange={(a) => set("avatar", a)} />
        <Field label="Name">
          <TextField
            accessibilityLabel="Name"
            maxLength={40}
            value={form.name}
            onChangeText={(v) => set("name", v)}
            placeholder="e.g. Dotfiles"
            autoComplete="off"
            autoCorrect={false}
            returnKeyType="done"
          />
        </Field>
        <RuntimeFields
          form={form}
          set={set}
          defaultCwd={defaultCwd}
          isNew
          desktopStart={{ from: desktopFrom, setFrom: setDesktopFrom }}
        />
      </ScrollView>
    </View>
  );
}

/** The preview perks up for a moment whenever you pick a new look (web's hover hop). */
function useHopOnChange(key: string): boolean {
  const [hop, setHop] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setHop(true);
    const t = setTimeout(() => setHop(false), 700);
    return () => clearTimeout(t);
  }, [key]);
  return hop;
}
