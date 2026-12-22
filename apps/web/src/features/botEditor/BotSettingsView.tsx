import type { Bot, BotInput } from "@open-bot/contracts";
import { Check } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { Button, cx, Field, inputClass, Row, RowCard } from "../../components/ui.tsx";
import { errorText, updateBot } from "@open-bot/client/state/actions";
import { DeleteBotDialog } from "./DeleteBotDialog.tsx";
import { useUi } from "../../state/ui.ts";
import { useConnection } from "@open-bot/client/state/connection";
import { cleanInput, inputFromBot, inputValid, sameInput } from "@open-bot/client/botForm";
import { AvatarPicker, InstructionsField, RuntimeFields } from "./BotForm.tsx";

const botDrafts = new Map<string, BotInput>();

/**
 * A bot's settings, saved as you go. `page`: inside the bot's page, which
 * scrolls as a whole and already shows the avatar up top.
 */
export function BotSettingsView({ bot, page = false }: { bot: Bot; page?: boolean }) {
  const defaultCwd = useConnection((s) => s.serverInfo?.defaultCwd ?? "~");
  const [base, setBase] = useState<BotInput>(() => inputFromBot(bot));
  const [form, setForm] = useState<BotInput>(() => botDrafts.get(bot.id) ?? base);
  const nameRef = useRef<HTMLInputElement>(null);
  const renameTick = useUi((s) => s.renameTick);
  useEffect(() => {
    if (renameTick) {
      nameRef.current?.focus({ preventScroll: false });
      nameRef.current?.select();
      useUi.setState({ renameTick: 0 });
    }
  }, [renameTick]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pickAvatar, setPickAvatar] = useState(false);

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

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!dirty || !valid || saving) return;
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
      if (pending.current.dirty && pending.current.valid)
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

  return (
    <form onSubmit={save} className={cx("flex flex-col", !page && "h-full min-h-0")}>
      <div
        className={cx(
          "flex flex-col gap-5",
          page ? "pb-4" : "min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-4",
        )}
      >
        <div
          className={cx(
            "flex gap-3 pb-1",
            page ? "flex-row flex-wrap items-center" : "flex-col items-center",
          )}
        >
          <button
            type="button"
            onClick={() => setPickAvatar((v) => !v)}
            aria-expanded={pickAvatar}
            title="Change avatar"
            className="rounded-full p-1 transition-transform duration-300 ease-[var(--ease-spring)] hover:scale-105"
          >
            <BlobAvatar avatar={form.avatar} size={page ? 40 : 72} state="idle" seed={bot.id} />
          </button>
          {pickAvatar ? (
            <div className="w-full animate-fade-in">
              <AvatarPicker value={form.avatar} onChange={(a) => set("avatar", a)} />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setPickAvatar(true)}
              className="h-[30px] rounded-full bg-field px-3 text-[14px] transition-colors hover:bg-pressed"
            >
              Change avatar
            </button>
          )}
        </div>
        <Field label="Name">
          <input
            className={inputClass}
            ref={nameRef}
            maxLength={40}
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            autoComplete="off"
          />
        </Field>
        <RuntimeFields form={form} set={set} defaultCwd={defaultCwd} isNew={false} botId={bot.id} />
        <InstructionsField value={form.instructions} onChange={(v) => set("instructions", v)} />

        <RowCard className="mt-2 shrink-0">
          <Row
            title="Delete bot"
            description={`Removes ${bot.name} and all of its chats from the gateway.`}
          >
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                setError(null);
                setConfirmDelete(true);
              }}
            >
              Delete
            </Button>
          </Row>
        </RowCard>
      </div>

      <div
        className={cx(
          "flex h-9 shrink-0 items-center text-[13px] text-ink-60",
          page ? "sticky bottom-0 bg-panel pl-3.5" : "mt-auto px-4",
        )}
        aria-live="polite"
      >
        {error ? (
          <span className="truncate text-red">Couldn’t save: {error}</span>
        ) : !valid && dirty ? (
          <span className="truncate">Fill in the name and working directory to save</span>
        ) : saving || (dirty && valid) ? (
          <span>Saving…</span>
        ) : saved ? (
          <span className="inline-flex items-center gap-1">
            <Check className="size-3.5" /> Saved
          </span>
        ) : (
          <span className="text-ink-40">Changes save automatically</span>
        )}
      </div>
      {confirmDelete ? (
        <DeleteBotDialog
          bot={bot}
          onClose={() => setConfirmDelete(false)}
          onDeleted={() => botDrafts.delete(bot.id)}
        />
      ) : null}
    </form>
  );
}
