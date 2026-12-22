import type { Avatar, BotInput } from "@open-bot/contracts";
import { useEffect, useMemo, useState } from "react";

import {
  AVATAR_COLORS,
  AVATAR_GROUPS,
  avatarName,
  avatarColorVar,
  BlobAvatar,
} from "../../components/BlobAvatar.tsx";
import {
  cx,
  Button,
  Dialog,
  Field,
  FORM_CARD,
  inputClass,
  providerLabel,
  runtimeModeInfo,
  textareaClass,
  Toggle,
} from "../../components/ui.tsx";
import { Select } from "../../components/Select.tsx";
import {
  computerDesktopInfo,
  REASONING_EFFORTS,
  reasoningEffortInfo,
} from "@open-bot/client/labels";
import { errorText, replaceDesktop } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { useConnection } from "@open-bot/client/state/connection";
import {
  providerUsable,
  revalidateProviders,
  useProviders,
  useBotModelSummary,
} from "@open-bot/client/state/providers";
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

export function AvatarPicker({
  value,
  onChange,
}: {
  value: Avatar;
  onChange: (avatar: Avatar) => void;
}) {
  // The shapes, a hairline, then the colors.
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-[inset_0_0_0_1px_var(--line-strong)]">
      {AVATAR_GROUPS.map((group) => (
        <div key={group.label}>
          <div className="mb-1.5 pl-1 text-[13px] leading-[18px] text-ink-60">{group.label}</div>
          <div role="radiogroup" aria-label={group.label} className="grid grid-cols-8 gap-0.5">
            {group.shapes.map((shape) => {
              const selected = value.shape === shape;
              return (
                <button
                  key={shape}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={avatarName(shape)}
                  title={avatarName(shape)}
                  onClick={() => onChange({ ...value, shape })}
                  className={cx(
                    "avatar-host flex aspect-square items-center justify-center rounded-xl transition-colors duration-100",
                    selected
                      ? "bg-selected shadow-[inset_0_0_0_1px_var(--line-strong)]"
                      : "hover:bg-hover",
                  )}
                >
                  <BlobAvatar avatar={{ shape, color: value.color }} size={32} state="idle" />
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div
        role="radiogroup"
        aria-label="Color"
        className="flex flex-wrap justify-between gap-y-2 border-t border-line pt-4"
      >
        {AVATAR_COLORS.map((color) => {
          const selected = value.color === color;
          return (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={colorName(color)}
              title={colorName(color)}
              onClick={() => onChange({ ...value, color })}
              style={{ background: avatarColorVar(color) }}
              className={cx(
                "size-7 rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)] transition-transform duration-150 hover:scale-110",
                selected && "ring-2 ring-ink ring-offset-2 ring-offset-card",
              )}
            />
          );
        })}
      </div>
    </div>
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
  set: <K extends keyof BotInput>(key: K, value: BotInput[K]) => void;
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

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Provider" hint={hint === undefined ? undefined : providerDetail(hint)}>
          <Select
            value={form.provider}
            onChange={(kind) => {
              set("provider", kind);
              set("model", null);
            }}
            options={PROVIDERS.map((kind) => {
              const status = providers?.find((p) => p.kind === kind);
              const usable = providers === null || providerUsable(status);
              return {
                value: kind,
                label: status?.label ?? providerLabel[kind],
                ...(usable ? {} : { detail: "Unavailable" }),
                disabled: !usable && form.provider !== kind,
              };
            })}
          />
        </Field>
        <Field label="Model">
          <Select
            value={form.model ?? ""}
            onChange={(id) => set("model", id || null)}
            options={[
              { value: "", label: choices.defaultLabel },
              {
                label: "Models",
                options: choices.models.map((m) => ({ value: m.id, label: m.label })),
              },
            ]}
          />
        </Field>
      </div>
      {/* A bot's own page says this under its name already. */}
      {isNew ? (
        <p className="-mt-1 truncate pl-3.5 text-[13px] leading-[18px] text-ink-60" title={summary}>
          {summary}
        </p>
      ) : null}
      {form.provider === "antigravity" ? null : (
        <Field label="Reasoning">
          <Select
            value={form.reasoningEffort ?? ""}
            onChange={(level) => set("reasoningEffort", level || null)}
            options={[
              { value: "", label: "Default" },
              ...REASONING_EFFORTS.map((level) => ({
                value: level,
                label: reasoningEffortInfo[level].label,
              })),
            ]}
          />
        </Field>
      )}
      <Field label="Working directory" hint="A folder on the gateway host.">
        <input
          className={cx(inputClass, "font-mono text-[14px]")}
          value={form.cwd}
          onChange={(e) => set("cwd", e.target.value)}
          placeholder={defaultCwd}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
        />
      </Field>
      <Field
        label="Permissions"
        hint={<span className={cx(permissions.warn && "text-orange")}>{permissions.text}</span>}
      >
        <Select
          value={form.runtimeMode}
          onChange={(mode) => {
            if (mode === "full-access") setConfirm("full-access");
            else set("runtimeMode", mode);
          }}
          options={MODES.map((m) => ({ value: m, label: runtimeModeInfo[m].label }))}
        />
      </Field>
      <div className={cx(FORM_CARD, "flex items-center gap-5")}>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] leading-[22px]">Can use the computer</div>
          <div className="mt-0.5 text-[14px] leading-[20px] text-ink-60">{COMPUTER_USE_DETAIL}</div>
        </div>
        <Toggle
          label="Can use the computer"
          checked={form.computerUse}
          onChange={(v) => {
            if (v && form.runtimeMode === "full-access") setConfirm("computer");
            else set("computerUse", v);
          }}
        />
      </div>
      {form.computerUse ? (
        <Field
          label="Which computer"
          hint={
            ownUnavailable && (form.computerDesktop ?? "mine") === "own"
              ? `Its own desktop: ${desktopsDetail}`
              : computerDesktopInfo[form.computerDesktop ?? "mine"].detail(hostname)
          }
        >
          <Select
            value={form.computerDesktop ?? "mine"}
            onChange={(desktop) => set("computerDesktop", desktop)}
            options={[
              {
                value: "own",
                label: computerDesktopInfo.own.label,
                ...(ownUnavailable ? { detail: "Needs a Linux gateway" } : {}),
                disabled: ownUnavailable,
              },
              { value: "mine", label: computerDesktopInfo.mine.label },
            ]}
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
      {confirm ? (
        <Dialog
          title={confirm === "computer" ? "Enable computer access?" : "Enable full access?"}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <div className="flex-1" />
              <Button variant="ghost" data-autofocus onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  if (confirm === "computer") set("computerUse", true);
                  else set("runtimeMode", "full-access");
                  setConfirm(null);
                }}
              >
                Enable
              </Button>
            </>
          }
        >
          <p className="text-orange">{fullAccessWarning(confirm, form.computerUse, hostname)}</p>
        </Dialog>
      ) : null}
    </>
  );
}

export function providerDetail(detail: string) {
  return detailPieces(detail).map((piece, i) =>
    piece.code ? (
      <code key={i} className="font-mono">
        {piece.text}
      </code>
    ) : (
      piece.text
    ),
  );
}

export function InstructionsField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label="Instructions" hint="Added to every chat: role, rules, conventions.">
      <textarea
        className={cx(textareaClass, "min-h-[120px]")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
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

/**
 * A bot's own desktop (docs/bot-desktops.md): keep it running, and on Create start it from a
 * copy of another bot's (its logins and settings); in Settings replace it with a copy or reset it.
 */
function DesktopFields({
  form,
  set,
  botId,
  desktopStart,
}: {
  form: BotInput;
  set: <K extends keyof BotInput>(key: K, value: BotInput[K]) => void;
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

  return (
    <>
      {desktopStart && others.length ? (
        <Field
          label="Start its desktop from"
          hint="A copy brings that bot's sign-ins, browser and app settings with it."
        >
          <Select
            value={desktopStart.from ?? ""}
            onChange={(id) => desktopStart.setFrom(id || null)}
            options={[
              { value: "", label: "An empty desktop" },
              ...others.map((b) => ({ value: b.id, label: `A copy of ${b.name}'s desktop` })),
            ]}
          />
        </Field>
      ) : null}
      <div className={cx(FORM_CARD, "flex items-center gap-5")}>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] leading-[22px]">Keep desktop running</div>
          <div className="mt-0.5 text-[14px] leading-[20px] text-ink-60">
            Otherwise it stops after 15 idle minutes (its files and sign-ins stay) and starts again
            when needed.
          </div>
        </div>
        <Toggle
          label="Keep desktop running"
          checked={form.keepDesktopRunning ?? false}
          onChange={(v) => set("keepDesktopRunning", v)}
        />
      </div>
      {botId ? (
        <div className={cx(FORM_CARD, "flex flex-col gap-2")}>
          <div className="text-[15px] leading-[22px]">Its desktop</div>
          <div className="text-[14px] leading-[20px] text-ink-60">
            {done ?? "Replace it with a copy of another bot's desktop, or start over."}
          </div>
          {error ? <div className="text-[14px] text-red">{error}</div> : null}
          <div className="mt-1 flex flex-wrap gap-2">
            {others.length ? (
              <Select
                variant="chip"
                value=""
                label="Replace with a copy of"
                placeholder="Replace with a copy of…"
                onChange={(id) => {
                  const b = bots[id];
                  if (b) setConfirm({ from: b.id, label: b.name });
                }}
                options={others.map((b) => ({ value: b.id, label: `${b.name}'s desktop` }))}
              />
            ) : null}
            <Button size="sm" variant="tonal" onClick={() => setConfirm({ from: null, label: "" })}>
              Reset to empty
            </Button>
          </div>
        </div>
      ) : null}
      {confirm ? (
        <Dialog
          title={confirm.from ? `Replace with ${confirm.label}'s desktop?` : "Reset its desktop?"}
          onClose={() => !busy && setConfirm(null)}
          footer={
            <>
              <div className="flex-1" />
              <Button variant="ghost" disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button variant="danger" loading={busy} onClick={() => void apply()}>
                {confirm.from ? "Replace" : "Reset"}
              </Button>
            </>
          }
        >
          <p className="text-ink-60">
            {confirm.from
              ? `${form.name || "This bot"}'s desktop closes and is replaced by a copy of ${confirm.label}'s, sign-ins included. Anything only on its current desktop is lost.`
              : `${form.name || "This bot"}'s desktop closes and starts over empty: no sign-ins, settings or downloads.`}
          </p>
        </Dialog>
      ) : null}
    </>
  );
}
