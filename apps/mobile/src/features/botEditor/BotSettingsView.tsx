import type { Bot, BotInput } from "@open-bot/contracts";
import { cleanInput, inputFromBot, inputValid, sameInput } from "@open-bot/client/botForm";
import { deleteBot, errorText, updateBot } from "@open-bot/client/state/actions";
import { useConnection } from "@open-bot/client/state/connection";
import { Check } from "lucide-react-native";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Keyboard, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { Button, ConfirmSheet, Field, Icon, Text, TextField } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { AvatarPicker, InstructionsField, RuntimeFields } from "./BotForm.tsx";

/** Unsaved edits per bot, kept across closing and reopening the sheet (as on web). */
const botDrafts = new Map<string, BotInput>();

/**
 * Bot details → Settings (web's BotSettingsView): the bot form with autosave.
 * Edits save 500 ms after you pause; leaving flushes anything not yet saved; typing that happens
 * while a save is in flight is kept.
 */
export function BotSettingsView({
  bot,
  rename,
  onRenamed,
  beforeDelete,
  header,
}: {
  bot: Bot;
  /** Shown above the form, scrolling with it (the bot page's cover and tabs). */
  header?: React.ReactNode;
  /** Focus and select the name (the roster menu's "Rename"). */
  rename: boolean;
  onRenamed: () => void;
  /** Called just before deleting, so the screen can take the bot's chat out from under it. */
  beforeDelete: () => void;
}) {
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const defaultCwd = useConnection((s) => s.serverInfo?.defaultCwd ?? "~");
  const [base, setBase] = useState<BotInput>(() => inputFromBot(bot));
  const [form, setForm] = useState<BotInput>(() => botDrafts.get(bot.id) ?? base);
  const nameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pickAvatar, setPickAvatar] = useState(false);
  const deleted = useRef(false);

  useEffect(() => {
    if (!rename) return;
    // Wait for the sheet to finish presenting before raising the keyboard.
    const t = setTimeout(() => {
      const input = nameRef.current;
      input?.focus();
      // Select the name so typing replaces it (native: setSelection; web build: the DOM input).
      if (typeof input?.setSelection === "function")
        input.setSelection(0, formRef.current.name.length);
      else (input as { select?: () => void } | null)?.select?.();
      onRenamed();
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request
  }, [rename]);

  // Someone else (another device) changed the bot: adopt it unless we have local edits.
  const remote = inputFromBot(bot);
  if (!sameInput(remote, base)) {
    setBase(remote);
    if (sameInput(form, base)) setForm(remote);
  }

  const set = <K extends keyof BotInput>(key: K, value: BotInput[K]) => {
    setSaved(false);
    setForm((current) => {
      const next = { ...current, [key]: value };
      if (sameInput(next, base)) botDrafts.delete(bot.id);
      else botDrafts.set(bot.id, next);
      return next;
    });
  };
  const dirty = !sameInput(form, base);
  const valid = inputValid(form);

  // ── autosave (no Save button to forget) ──
  const formRef = useRef(form);
  const pending = useRef({ dirty, valid });
  useEffect(() => {
    formRef.current = form;
    pending.current = { dirty, valid };
  });

  const save = async () => {
    if (!dirty || !valid || saving || deleted.current) return;
    const snapshot = formRef.current;
    setSaving(true);
    setError(null);
    try {
      const input = inputFromBot(await updateBot(bot.id, cleanInput(snapshot)));
      setBase(input);
      // Keep typing that happened while the request was in flight.
      if (sameInput(formRef.current, snapshot)) {
        botDrafts.delete(bot.id);
        setForm(input);
      }
      setSaved(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  // Debounced: selects/toggles save almost at once, typing saves once you pause.
  useEffect(() => {
    if (!dirty || !valid || saving) return;
    const t = setTimeout(() => void save(), 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save reads refs
  }, [form, dirty, valid, saving]);

  // Leaving the view (or switching bots) flushes anything not yet saved.
  useEffect(
    () => () => {
      if (!deleted.current && pending.current.dirty && pending.current.valid)
        void updateBot(bot.id, cleanInput(formRef.current))
          .then(() => botDrafts.delete(bot.id))
          .catch(() => undefined);
    },
    [bot.id],
  );

  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2200);
    return () => clearTimeout(t);
  }, [saved]);

  const remove = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    deleted.current = true;
    beforeDelete();
    try {
      // The activity store drops the bot; the screen then closes itself.
      await deleteBot(bot.id);
      botDrafts.delete(bot.id);
    } catch (e) {
      deleted.current = false;
      setDeleteError(errorText(e));
      setDeleting(false);
    }
  };

  // Instructions sit at the bottom of the form, and the keyboard inset alone doesn't bring a
  // focused multiline field into view: scroll to the end once the keyboard is up.
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const revealInstructions = () => {
    const reveal = () => scroller.current?.scrollToEnd({ animated: true });
    if (Keyboard.isVisible()) {
      reveal();
      return;
    }
    const sub = Keyboard.addListener("keyboardDidShow", () => {
      sub.remove();
      reveal();
    });
    setTimeout(() => sub.remove(), 1500);
  };

  return (
    <View className="flex-1">
      <ScrollView
        ref={scroller}
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentContainerClassName="gap-4 px-4 pt-2 pb-6"
      >
        {header}
        <View
          className={
            header ? "flex-row flex-wrap items-center gap-3 pb-1" : "items-center gap-2 pb-1"
          }
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change avatar"
            accessibilityState={{ expanded: pickAvatar }}
            onPress={() => setPickAvatar((v) => !v)}
            className="rounded-full p-1"
          >
            {({ pressed }) => (
              <BlobAvatar
                avatar={form.avatar}
                size={header ? 44 : 72}
                state="idle"
                seed={bot.id}
                hopping={pressed}
              />
            )}
          </Pressable>
          {pickAvatar ? (
            <View className="w-full">
              <AvatarPicker value={form.avatar} onChange={(a) => set("avatar", a)} />
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => setPickAvatar(true)}
              hitSlop={8}
              className="rounded-md px-1.5 active:opacity-60"
            >
              <Text className="text-[13px] text-ink-60">Change avatar</Text>
            </Pressable>
          )}
        </View>
        <Field label="Name">
          <TextField
            ref={nameRef}
            accessibilityLabel="Name"
            maxLength={40}
            value={form.name}
            onChangeText={(v) => set("name", v)}
            autoComplete="off"
            autoCorrect={false}
            returnKeyType="done"
          />
        </Field>
        <RuntimeFields form={form} set={set} defaultCwd={defaultCwd} isNew={false} botId={bot.id} />
        <InstructionsField
          value={form.instructions}
          onChange={(v) => set("instructions", v)}
          onFocus={revealInstructions}
        />

        <View className="mt-2 gap-2 rounded-xl bg-card px-4 py-3">
          <Text className="text-[15px] leading-5">Delete bot</Text>
          <Text className="text-[13px] leading-[18px] text-ink-60">
            Removes {bot.name} and all of its chats from the gateway.
          </Text>
          <View className="mt-1 flex-row">
            <Button
              size="sm"
              variant="destructive"
              onPress={() => {
                setDeleteError(null);
                setConfirmDelete(true);
              }}
            >
              Delete bot
            </Button>
          </View>
        </View>
      </ScrollView>

      <View
        accessibilityLiveRegion="polite"
        className="shrink-0 flex-row items-center border-t border-line px-4 pt-2.5"
        style={{ paddingBottom: Math.max(insets.bottom, 10) }}
      >
        {error ? (
          <Text className="flex-1 text-[13px] text-red" numberOfLines={1}>
            Couldn’t save: {error}
          </Text>
        ) : !valid && dirty ? (
          <Text className="flex-1 text-[13px] text-ink-60" numberOfLines={1}>
            Fill in the name and working directory to save
          </Text>
        ) : saving || (dirty && valid) ? (
          <Text className="text-[13px] text-ink-60">Saving…</Text>
        ) : saved ? (
          <View className="flex-row items-center gap-1">
            <Icon icon={Check} size={14} color={colors.ink60} />
            <Text className="text-[13px] text-ink-60">Saved</Text>
          </View>
        ) : (
          <Text className="text-[13px] text-ink-40">Changes save automatically</Text>
        )}
      </View>

      <ConfirmSheet
        visible={confirmDelete}
        title="Delete this bot?"
        confirmLabel="Delete"
        loading={deleting}
        error={deleteError}
        onCancel={() => {
          if (!deleting) setConfirmDelete(false);
        }}
        onConfirm={() => void remove()}
      >
        <Text className="text-[15px] leading-[21px] text-ink-60">
          This removes {bot.name} and all of its chats from the gateway.
        </Text>
      </ConfirmSheet>
    </View>
  );
}
