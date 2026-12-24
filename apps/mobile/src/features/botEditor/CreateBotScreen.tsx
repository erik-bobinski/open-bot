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
import { providerUsable, useBotModelSummary, useProviders } from "@open-bot/client/state/providers";
import { useNavigation } from "@react-navigation/native";
import { ChevronDown, X } from "lucide-react-native";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AgentReadiness } from "../../components/AgentReadiness.tsx";
import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { SheetHeader } from "../../components/SheetHeader.tsx";
import { Button, cx, Icon, IconButton, Text, TextField } from "../../components/ui.tsx";
import { useFocusedInView } from "../../components/useFocusedInView.ts";
import { useColors } from "../../theme.ts";
import { useKeyboardHeight } from "../computer/useKeyboardHeight.ts";
import { AvatarPicker, RuntimeFields, useUsableProvider } from "./BotForm.tsx";

/**
 * Web's CreateBotDialog as an iOS sheet: the new bot and its name first, then how it looks, and the
 * rest folded away, since what it starts with is fine for most. Creating opens the new bot's chat
 * (the shared openThread pops this sheet and pushes the chat).
 */
export function CreateBotScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const colors = useColors();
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
  useUsableProvider(form, set);
  const summary = useBotModelSummary(form);
  // Unknown until the gateway has said, or when it can't: nothing to warn about yet.
  const ready = useProviders((s) => s.list?.some(providerUsable));
  const keyboard = useKeyboardHeight();
  const [advanced, setAdvanced] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const inView = useFocusedInView(scroll);
  const advancedAt = useRef(0);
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

  const pad = keyboard ? keyboard + 8 : Math.max(insets.bottom, 16);
  return (
    <View className="flex-1 bg-panel">
      <SheetHeader
        title="New bot"
        left={<IconButton label="Cancel" icon={X} size={22} round onPress={close} />}
      />
      <ScrollView
        ref={scroll}
        {...inView}
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        contentContainerClassName="gap-4 px-5 pb-5"
      >
        <View className="items-center pt-1 pb-2">
          <BlobAvatar avatar={form.avatar} size={132} state="idle" seed="new" hopping={hop} />
        </View>
        {error ? (
          <Text
            accessibilityRole="alert"
            className="rounded-xl bg-red-soft px-3.5 py-2.5 text-[15px] text-red"
          >
            {error}
          </Text>
        ) : null}
        <TextField
          accessibilityLabel="Name"
          maxLength={40}
          value={form.name}
          onChangeText={(v) => set("name", v)}
          placeholder="Name your bot"
          autoComplete="off"
          autoCorrect={false}
          returnKeyType="done"
          textAlign="center"
          className="h-[58px] rounded-2xl text-[21px] font-medium"
        />
        {ready === false ? <AgentReadiness /> : null}
        <Templates picked={template} onPick={pick} />
        <AvatarPicker value={form.avatar} onChange={(a) => set("avatar", a)} />
        <View onLayout={(e) => (advancedAt.current = e.nativeEvent.layout.y)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Advanced. ${summary}`}
            accessibilityState={{ expanded: advanced }}
            onPress={() => {
              setAdvanced(!advanced);
              if (!advanced)
                // Once it's there to scroll to.
                setTimeout(
                  () => scroll.current?.scrollTo({ y: advancedAt.current - 8, animated: true }),
                  50,
                );
            }}
            className="min-h-[56px] flex-row items-center gap-3 rounded-2xl border border-line-strong bg-card px-3.5 py-2 active:bg-pressed"
          >
            <View className="min-w-0 flex-1">
              <Text className="text-[16px] leading-[21px]">Advanced</Text>
              <Text className="text-[14px] leading-[19px] text-ink-60" numberOfLines={1}>
                {summary}
              </Text>
            </View>
            <View style={{ transform: [{ rotate: advanced ? "180deg" : "0deg" }] }}>
              <Icon icon={ChevronDown} size={18} color={colors.ink40} />
            </View>
          </Pressable>
        </View>
        {advanced ? (
          <RuntimeFields
            form={form}
            set={set}
            defaultCwd={defaultCwd}
            isNew
            desktopStart={{ from: desktopFrom, setFrom: setDesktopFrom }}
          />
        ) : null}
      </ScrollView>
      <View className="border-t border-line px-[30px] pt-2.5" style={{ paddingBottom: pad }}>
        <Button
          variant="primary"
          size="lg"
          disabled={!valid}
          loading={saving}
          onPress={() => void submit()}
        >
          {template ? "Create and start" : "Create"}
        </Button>
      </View>
    </View>
  );
}

/** Ready-made bots, in one row: a tap fills in the rest, another tap takes it back. */
function Templates({
  picked,
  onPick,
}: {
  picked: BotTemplate | null;
  onPick: (template: BotTemplate | null) => void;
}) {
  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityLabel="Start from a template"
        keyboardShouldPersistTaps="handled"
        className="-mx-5"
        contentContainerClassName="gap-2 px-5"
      >
        {BOT_TEMPLATES.map((t) => {
          const on = picked?.id === t.id;
          return (
            <Pressable
              key={t.id}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${t.name}: ${t.tagline}`}
              onPress={() => onPick(on ? null : t)}
              className={cx(
                "h-10 flex-row items-center gap-2 rounded-full border pr-3.5 pl-2",
                on ? "border-ink-30 bg-selected" : "border-line bg-card active:bg-pressed",
              )}
            >
              <BlobAvatar avatar={t.avatar} size={24} state="still" seed={t.id} />
              <Text className="text-[15px]">{t.name}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {picked ? (
        <Text className="mt-2.5 px-1 text-[14px] leading-[20px] text-ink-60">
          {picked.tagline} It starts by asking you a couple of questions, then sets up its own
          crons.
          {picked.apps?.length
            ? ` Works best with ${picked.apps.map((id) => catalogApp(id)?.name ?? id).join(" and ")} (Settings → Connect apps).`
            : ""}
        </Text>
      ) : null}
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
