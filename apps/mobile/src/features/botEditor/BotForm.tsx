import {
  type Avatar,
  type BotInput,
  type ProviderKind,
  type RuntimeMode,
} from "@open-bot/contracts";
import { AVATAR_HEX } from "@open-bot/client/avatar";
import {
  colorName,
  COMPUTER_USE_DETAIL,
  detailPieces,
  fullAccessWarning,
  modelChoices,
  MODES,
  permissionsHint,
  providerHint,
  PROVIDERS,
  usableProviderFallback,
} from "@open-bot/client/botForm";
import {
  providerLabel,
  REASONING_EFFORTS,
  computerDesktopInfo,
  reasoningEffortInfo,
  runtimeModeInfo,
} from "@open-bot/client/labels";
import { errorText, replaceDesktop } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { useConnection } from "@open-bot/client/state/connection";
import {
  providerUsable,
  revalidateProviders,
  useBotModelSummary,
  useProviders,
} from "@open-bot/client/state/providers";
import { Check, ChevronDown } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import {
  AVATAR_COLORS,
  AVATAR_GROUPS,
  avatarName,
  BlobAvatar,
} from "../../components/BlobAvatar.tsx";
import {
  Button,
  ConfirmSheet,
  cx,
  Field,
  Icon,
  Sheet,
  Text,
  TextField,
  Toggle,
} from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";

/**
 * Mobile counterparts of apps/web/src/features/botEditor/BotForm.tsx: the avatar picker and the
 * runtime fields shared by Create bot and Bot settings. The logic lives in @open-bot/client/botForm.
 */
export type SetField = <K extends keyof BotInput>(key: K, value: BotInput[K]) => void;

export function AvatarPicker({
  value,
  onChange,
}: {
  value: Avatar;
  onChange: (avatar: Avatar) => void;
}) {
  return (
    <View className="gap-3">
      {AVATAR_GROUPS.map((group) => (
        <View key={group.label}>
          <Text className="mb-1 px-1 text-[13px] text-ink-60">{group.label}</Text>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={group.label}
            className="flex-row flex-wrap"
          >
            {group.shapes.map((shape) => (
              <ShapeCell
                key={shape}
                shape={shape}
                color={value.color}
                selected={value.shape === shape}
                onPress={() => onChange({ ...value, shape })}
              />
            ))}
          </View>
        </View>
      ))}
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Color"
        className="flex-row flex-wrap justify-between pt-1"
      >
        {AVATAR_COLORS.map((color) => {
          const selected = value.color === color;
          return (
            <Pressable
              key={color}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={colorName(color)}
              hitSlop={4}
              onPress={() => onChange({ ...value, color })}
              className={cx(
                // Eleven in one row, down to the narrowest phones.
                "size-[30px] items-center justify-center rounded-full",
                selected && "border-2 border-ink",
              )}
            >
              <View
                className="size-[22px] rounded-full"
                style={{ backgroundColor: AVATAR_HEX[color] }}
              />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** One avatar choice: 1/8 of the row, hops while pressed (web's hover). */
function ShapeCell({
  shape,
  color,
  selected,
  onPress,
}: {
  shape: Avatar["shape"];
  color: Avatar["color"];
  selected: boolean;
  onPress: () => void;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <View className="aspect-square w-[12.5%] p-0.5">
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ selected }}
        accessibilityLabel={avatarName(shape)}
        onPress={onPress}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        className={cx(
          "flex-1 items-center justify-center rounded-[10px]",
          selected ? "bg-selected" : "active:bg-pressed",
        )}
      >
        <BlobAvatar avatar={{ shape, color }} size={28} state="idle" hopping={pressed} />
      </Pressable>
    </View>
  );
}

/** Text with `code` spans (provider details like "run `codex login`"). */
export function DetailText({
  text,
  className = "px-0.5 text-[13px] leading-[18px] text-ink-40",
}: {
  text: string;
  className?: string;
}) {
  return (
    <Text className={className}>
      {detailPieces(text).map((piece, i) =>
        piece.code ? (
          <Text key={i} className="font-mono text-[12.5px] text-ink-60">
            {piece.text}
          </Text>
        ) : (
          piece.text
        ),
      )}
    </Text>
  );
}

interface PickerOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly detail?: string | undefined;
  readonly disabled?: boolean | undefined;
}

/** Web's <Select> with <option disabled> and <optgroup>: a field that opens a picker sheet. */
function PickerField<T extends string>({
  title,
  value,
  label,
  sections,
  onChange,
}: {
  title: string;
  value: T;
  label: string;
  sections: ReadonlyArray<{ title?: string; options: ReadonlyArray<PickerOption<T>> }>;
  onChange: (value: T) => void;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  // The pick is applied once the sheet is fully gone: a change can open another sheet (the
  // full-access confirmation), and iOS won't present one over a modal that's still closing,
  // leaving an invisible layer that swallows every touch.
  const picked = useRef<{ value: T } | null>(null);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}: ${label}`}
        onPress={() => setOpen(true)}
        className="min-h-11 flex-row items-center gap-2 rounded-xl border border-line-strong bg-card pr-2.5 pl-3.5 active:bg-pressed"
      >
        <Text className="flex-1 text-[16px]" numberOfLines={1}>
          {label}
        </Text>
        <ChevronDown size={16} color={colors.ink40} strokeWidth={1.8} />
      </Pressable>
      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        title={title}
        scroll={false}
        onDismissed={() => {
          const pick = picked.current;
          picked.current = null;
          if (pick) onChange(pick.value);
        }}
      >
        <ScrollView className="max-h-[480px]" contentContainerClassName="px-3 pb-1">
          {sections.map((section, i) => (
            <View key={section.title ?? i}>
              {section.title ? (
                <Text className="px-3 pt-3 pb-1 text-[14px] text-ink-60">{section.title}</Text>
              ) : null}
              {section.options.map((o) => (
                <Pressable
                  key={o.value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: o.value === value, disabled: o.disabled }}
                  disabled={o.disabled}
                  onPress={() => {
                    picked.current = { value: o.value };
                    setOpen(false);
                  }}
                  className={cx(
                    "min-h-12 flex-row items-center gap-3 rounded-xl px-3 py-2.5 active:bg-pressed",
                    o.disabled && "opacity-40",
                  )}
                >
                  <View className="min-w-0 flex-1">
                    <Text className="text-[16px]">{o.label}</Text>
                    {o.detail ? (
                      <DetailText
                        text={o.detail}
                        className="mt-0.5 text-[14px] leading-[20px] text-ink-60"
                      />
                    ) : null}
                  </View>
                  {o.value === value ? <Icon icon={Check} size={18} color={colors.ink} /> : null}
                </Pressable>
              ))}
            </View>
          ))}
        </ScrollView>
      </Sheet>
    </>
  );
}

/** Provider / model / cwd / runtime mode / computer: shared by Create and Bot settings. */
export function RuntimeFields({
  form,
  set,
  defaultCwd,
  isNew,
  botId,
  desktopStart,
}: {
  form: BotInput;
  set: SetField;
  defaultCwd: string;
  isNew: boolean;
  /** Settings: the bot being edited (its desktop can be replaced or reset). */
  botId?: string;
  /** Create: which bot's desktop the new one starts from (null = empty). */
  desktopStart?: DesktopStart;
}) {
  const hostname = useConnection((s) => s.serverInfo?.hostname ?? "the gateway");
  const desktopsInfo = useConnection((s) => s.serverInfo?.botDesktops);
  // Older gateways don't say; treat them as not having bot desktops.
  const ownUnavailable = desktopsInfo?.available !== true;
  const desktopsDetail = desktopsInfo?.detail || "Needs a newer gateway.";
  const [confirm, setConfirm] = useState<"full-access" | "computer" | null>(null);
  const summary = useBotModelSummary(form);
  const providers = useProviders((s) => s.list);
  const providersError = useProviders((s) => s.error);

  useEffect(() => {
    revalidateProviders();
  }, []);

  // New bot: start on the first provider that is actually usable.
  useEffect(() => {
    if (!isNew || !providers) return;
    const first = usableProviderFallback(providers, form.provider);
    if (first) {
      set("provider", first);
      set("model", null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providers, isNew]);

  const current = providers?.find((p) => p.kind === form.provider);
  const models = useMemo(() => current?.models ?? [], [current]);
  const choices = modelChoices(models, form.model);
  const hint = providerHint(current, providers, providersError);
  const permissions = permissionsHint(form, hostname);

  const providerOptions = PROVIDERS.map((kind): PickerOption<ProviderKind> => {
    const status = providers?.find((p) => p.kind === kind);
    const usable = providers === null || providerUsable(status);
    return {
      value: kind,
      label: `${status?.label ?? providerLabel[kind]}${usable ? "" : " (unavailable)"}`,
      detail: status
        ? !status.installed
          ? "Not installed on the gateway host"
          : status.detail || undefined
        : undefined,
      disabled: !usable && form.provider !== kind,
    };
  });
  const modelLabel =
    form.model === null
      ? choices.defaultLabel
      : (choices.models.find((m) => m.id === form.model)?.label ?? form.model);

  return (
    <>
      <Field label="Provider" hint={hint === undefined ? undefined : <DetailText text={hint} />}>
        <PickerField
          title="Provider"
          value={form.provider}
          label={providerOptions.find((o) => o.value === form.provider)?.label ?? form.provider}
          sections={[{ options: providerOptions }]}
          onChange={(kind) => {
            set("provider", kind);
            set("model", null);
          }}
        />
      </Field>
      <Field label="Model">
        <PickerField
          title="Model"
          value={form.model ?? ""}
          label={modelLabel}
          sections={[
            { options: [{ value: "", label: choices.defaultLabel }] },
            {
              title: "Models",
              options: choices.models.map((m) => ({ value: m.id, label: m.label })),
            },
          ]}
          onChange={(id) => set("model", id === "" ? null : id)}
        />
      </Field>
      <Text className="-mt-1 px-0.5 text-[14px] text-ink-60" numberOfLines={1}>
        {summary}
      </Text>
      {form.provider === "antigravity" ? null : (
        <Field label="Reasoning">
          <PickerField
            title="Reasoning"
            value={form.reasoningEffort ?? ""}
            label={
              form.reasoningEffort ? reasoningEffortInfo[form.reasoningEffort].label : "Default"
            }
            sections={[
              {
                options: [
                  { value: "", label: "Default", detail: "Whatever the model uses on its own." },
                  ...REASONING_EFFORTS.map((level) => ({
                    value: level,
                    label: reasoningEffortInfo[level].label,
                    detail: reasoningEffortInfo[level].detail,
                  })),
                ],
              },
            ]}
            onChange={(level) => set("reasoningEffort", level === "" ? null : level)}
          />
        </Field>
      )}
      <Field label="Working directory" hint="A folder on the gateway host.">
        <TextField
          accessibilityLabel="Working directory"
          className="font-mono text-[15px]"
          value={form.cwd}
          onChangeText={(v) => set("cwd", v)}
          placeholder={defaultCwd}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
        />
      </Field>
      <Field
        label="Permissions"
        hint={
          <Text
            className={cx(
              "px-0.5 text-[13px] leading-[18px]",
              permissions.warn ? "text-orange" : "text-ink-40",
            )}
          >
            {permissions.text}
          </Text>
        }
      >
        <PickerField<RuntimeMode>
          title="Permissions"
          value={form.runtimeMode}
          label={runtimeModeInfo[form.runtimeMode].label}
          sections={[
            {
              options: MODES.map((m) => ({
                value: m,
                label: runtimeModeInfo[m].label,
                detail: runtimeModeInfo[m].detail,
              })),
            },
          ]}
          onChange={(value) => {
            if (value === "full-access" && form.runtimeMode !== value) setConfirm("full-access");
            else set("runtimeMode", value);
          }}
        />
      </Field>
      <View className="flex-row items-center gap-4 rounded-xl bg-card px-4 py-3">
        <View className="min-w-0 flex-1">
          <Text className="text-[15px] leading-5">Can use the computer</Text>
          <Text className="mt-0.5 text-[14px] leading-[20px] text-ink-60">
            {COMPUTER_USE_DETAIL}
          </Text>
        </View>
        <Toggle
          label="Can use the computer"
          checked={form.computerUse}
          onChange={(v) => {
            if (v && form.runtimeMode === "full-access") setConfirm("computer");
            else set("computerUse", v);
          }}
        />
      </View>
      {form.computerUse ? (
        <Field
          label="Which computer"
          hint={
            ownUnavailable && (form.computerDesktop ?? "mine") === "own"
              ? `Its own desktop: ${desktopsDetail}`
              : computerDesktopInfo[form.computerDesktop ?? "mine"].detail(hostname)
          }
        >
          <PickerField<"own" | "mine">
            title="Which computer"
            value={form.computerDesktop ?? "mine"}
            label={computerDesktopInfo[form.computerDesktop ?? "mine"].label}
            sections={[
              {
                options: [
                  {
                    value: "own",
                    label: computerDesktopInfo.own.label,
                    detail: ownUnavailable
                      ? desktopsDetail
                      : computerDesktopInfo.own.detail(hostname),
                    disabled: ownUnavailable,
                  },
                  {
                    value: "mine",
                    label: computerDesktopInfo.mine.label,
                    detail: computerDesktopInfo.mine.detail(hostname),
                  },
                ],
              },
            ]}
            onChange={(v) => set("computerDesktop", v)}
          />
        </Field>
      ) : null}
      {form.computerUse && form.computerDesktop === "own" && !ownUnavailable ? (
        <DesktopFields
          form={form}
          set={set}
          {...(botId ? { botId } : {})}
          {...(desktopStart ? { desktopStart } : {})}
        />
      ) : null}
      <ConfirmSheet
        visible={confirm !== null}
        title={confirm === "computer" ? "Enable computer access?" : "Enable full access?"}
        confirmLabel="Enable"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm === "computer") set("computerUse", true);
          else set("runtimeMode", "full-access");
          setConfirm(null);
        }}
      >
        <Text className="text-[15px] leading-[21px] text-orange">
          {fullAccessWarning(confirm ?? "full-access", form.computerUse, hostname)}
        </Text>
      </ConfirmSheet>
    </>
  );
}

export function InstructionsField({
  value,
  onChange,
  onFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  onFocus?: () => void;
}) {
  return (
    <Field label="Instructions" hint="Added to every chat: role, rules, conventions.">
      <TextField
        accessibilityLabel="Instructions"
        multiline
        textAlignVertical="top"
        scrollEnabled={false}
        className="min-h-[120px] leading-[22px]"
        value={value}
        onChangeText={onChange}
        onFocus={onFocus}
        placeholder="You maintain the home-server dotfiles. Prefer small commits…"
      />
    </Field>
  );
}

/** Create bot: start the new bot's desktop from a copy of another's, or empty. */
export interface DesktopStart {
  readonly from: string | null;
  readonly setFrom: (botId: string | null) => void;
}

/** Web's DesktopFields: keep running, start from a copy, replace with a copy, reset. */
function DesktopFields({
  form,
  set,
  botId,
  desktopStart,
}: {
  form: BotInput;
  set: SetField;
  botId?: string;
  desktopStart?: DesktopStart;
}) {
  const bots = useActivity((s) => s.bots);
  const others = Object.values(bots)
    .filter((b) => b.id !== botId && b.computerUse && b.computerDesktop === "own")
    .sort((a, b) => a.name.localeCompare(b.name));
  const [confirm, setConfirm] = useState<{ from: string | null; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const apply = async () => {
    if (!confirm || !botId) return;
    setBusy(true);
    setError(null);
    try {
      await replaceDesktop(botId, confirm.from);
      setDone(
        confirm.from ? `Now a copy of ${confirm.label}'s desktop.` : "Reset to an empty desktop.",
      );
      setConfirm(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const copyOptions = others.map((b) => ({ value: b.id, label: `${b.name}'s desktop` }));

  return (
    <>
      {desktopStart && others.length ? (
        <Field
          label="Start its desktop from"
          hint="A copy brings that bot's sign-ins, browser and app settings with it."
        >
          <PickerField<string>
            title="Start its desktop from"
            value={desktopStart.from ?? ""}
            label={
              desktopStart.from
                ? `A copy of ${bots[desktopStart.from]?.name ?? "another bot"}'s desktop`
                : "An empty desktop"
            }
            sections={[{ options: [{ value: "", label: "An empty desktop" }, ...copyOptions] }]}
            onChange={(v) => desktopStart.setFrom(v || null)}
          />
        </Field>
      ) : null}
      <View className="flex-row items-center gap-4 rounded-xl bg-card px-4 py-3">
        <View className="min-w-0 flex-1">
          <Text className="text-[15px] leading-5">Keep desktop running</Text>
          <Text className="mt-0.5 text-[14px] leading-[20px] text-ink-60">
            Otherwise it stops after 15 idle minutes (its files and sign-ins stay) and starts again
            when needed.
          </Text>
        </View>
        <Toggle
          label="Keep desktop running"
          checked={form.keepDesktopRunning ?? false}
          onChange={(v) => set("keepDesktopRunning", v)}
        />
      </View>
      {botId ? (
        <View className="gap-2 rounded-xl bg-card px-4 py-3">
          <Text className="text-[15px] leading-5">Its desktop</Text>
          <Text className="text-[14px] leading-[20px] text-ink-60">
            {done ?? "Replace it with a copy of another bot's desktop, or start over."}
          </Text>
          {error ? <Text className="text-[14px] text-red">{error}</Text> : null}
          {others.length ? (
            <PickerField<string>
              title="Replace with a copy of"
              value=""
              label="Replace with a copy of…"
              sections={[{ options: copyOptions }]}
              onChange={(v) => {
                const b = bots[v];
                if (b) setConfirm({ from: b.id, label: b.name });
              }}
            />
          ) : null}
          <View className="flex-row">
            <Button size="sm" variant="tonal" onPress={() => setConfirm({ from: null, label: "" })}>
              Reset to empty
            </Button>
          </View>
        </View>
      ) : null}
      <ConfirmSheet
        visible={confirm !== null}
        title={confirm?.from ? `Replace with ${confirm.label}'s desktop?` : "Reset its desktop?"}
        confirmLabel={confirm?.from ? "Replace" : "Reset"}
        loading={busy}
        error={error}
        onCancel={() => !busy && setConfirm(null)}
        onConfirm={() => void apply()}
      >
        <Text className="text-[15px] leading-[21px] text-ink-60">
          {confirm?.from
            ? `${form.name || "This bot"}'s desktop closes and is replaced by a copy of ${confirm.label}'s, sign-ins included. Anything only on its current desktop is lost.`
            : `${form.name || "This bot"}'s desktop closes and starts over empty: no sign-ins, settings or downloads.`}
        </Text>
      </ConfirmSheet>
    </>
  );
}
