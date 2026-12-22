import type { BotInput } from "@open-bot/contracts";
import { useState, type FormEvent } from "react";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { Button, cx, Dialog, Field, inputClass } from "../../components/ui.tsx";
import { createBot, errorText, replaceDesktop } from "@open-bot/client/state/actions";
import { toast } from "@open-bot/client/state/toast";
import { useActivity } from "@open-bot/client/state/activity";
import { useConnection } from "@open-bot/client/state/connection";
import { setCreateBotOpen, useUi } from "../../state/ui.ts";
import { focusComposer } from "../chat/Composer.tsx";
import { cleanInput, inputValid, newBotInput } from "@open-bot/client/botForm";
import {
  applyTemplate,
  BOT_TEMPLATES,
  kickoffTemplate,
  type BotTemplate,
} from "@open-bot/client/templates";
import { catalogApp } from "@open-bot/client/apps";
import { AvatarPicker, RuntimeFields } from "./BotForm.tsx";

export function CreateBotHost() {
  const open = useUi((s) => s.createBotOpen);
  return open ? <CreateBotDialog /> : null;
}

function CreateBotDialog() {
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
  const close = () => setCreateBotOpen(false);
  const valid = inputValid(form);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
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
      close();
      requestAnimationFrame(focusComposer);
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  return (
    <Dialog
      title="Create new bot"
      center
      onClose={close}
      className="max-h-[min(92dvh,720px)] sm:max-w-[440px]"
      footer={
        <>
          {error ? <p className="w-full text-[14px] text-red">{error}</p> : null}
          <Button className="flex-1" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="flex-1"
            type="submit"
            form="create-bot"
            loading={saving}
            disabled={!valid}
          >
            {template ? "Create and start" : "Create"}
          </Button>
        </>
      }
    >
      <form id="create-bot" onSubmit={submit} className="flex flex-col gap-3">
        <div className="flex justify-center pb-1">
          <BlobAvatar avatar={form.avatar} size={96} state="idle" seed="new" />
        </div>
        <Field label="Name">
          <input
            className={inputClass}
            maxLength={40}
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="Name your bot"
            data-autofocus
            autoComplete="off"
          />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="pl-3.5 text-[13px] leading-[18px] text-ink-60">Avatar</span>
          <AvatarPicker value={form.avatar} onChange={(a) => set("avatar", a)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="pl-3.5 text-[13px] leading-[18px] text-ink-60">
            Or start from a template
          </span>
          <div className="-mx-6 flex gap-2 overflow-x-auto px-6 pb-1">
            {BOT_TEMPLATES.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={template?.id === t.id}
                onClick={() => pick(template?.id === t.id ? null : t)}
                title={t.tagline}
                className={cx(
                  "avatar-host flex w-[132px] shrink-0 flex-col items-start gap-1.5 rounded-2xl p-3 text-left transition-colors",
                  template?.id === t.id
                    ? "bg-selected shadow-[inset_0_0_0_1.5px_var(--ink-30)]"
                    : "bg-card shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-elevated-hover",
                )}
              >
                <BlobAvatar avatar={t.avatar} size={30} state="idle" seed={t.id} />
                <span className="text-[14px] leading-[20px] font-medium">{t.name}</span>
                <span className="line-clamp-2 text-[13px] leading-[18px] text-ink-60">
                  {t.tagline}
                </span>
              </button>
            ))}
          </div>
          {template ? (
            <p className="mt-1 pl-3.5 text-[13px] leading-[18px] text-ink-60">
              It starts by asking you a couple of questions, then sets up its own crons.
              {template.apps?.length
                ? ` Works best with ${template.apps
                    .map((id) => catalogApp(id)?.name ?? id)
                    .join(" and ")} (Connect apps).`
                : ""}
            </p>
          ) : null}
        </div>
        <RuntimeFields
          form={form}
          set={set}
          defaultCwd={defaultCwd}
          isNew
          desktopStart={{ from: desktopFrom, setFrom: setDesktopFrom }}
        />
      </form>
    </Dialog>
  );
}
