import { type Avatar, type Bot, type Group, MAX_GROUP_BOTS } from "@open-bot/contracts";
import { Check, Plus, Search } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { AvatarCluster } from "../../components/GroupAvatar.tsx";
import { Button, cx, Dialog, Field, inputClass, textareaClass } from "../../components/ui.tsx";
import { errorText } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { setDraft } from "@open-bot/client/state/drafts";
import { createGroup, nameList, updateGroup, useGroups } from "@open-bot/client/state/groups";
import { closeGroupDialog, setCreateBotOpen, useUi } from "../../state/ui.ts";
import { AvatarPicker } from "../botEditor/BotForm.tsx";
import { focusComposer } from "../chat/Composer.tsx";

export function GroupDialogHost() {
  const state = useUi((s) => s.groupDialog);
  const group = useGroups((s) => (state?.kind === "edit" ? s.groups[state.groupId] : undefined));
  if (state?.kind === "new")
    return <GroupDialog initial={state.memberIds} draft={state.draft} group={null} />;
  return state && group ? <GroupDialog initial={group.memberIds} draft="" group={group} /> : null;
}

/** New group chat, or an existing one's name, bots, purpose and avatar. */
function GroupDialog({
  initial,
  draft,
  group,
}: {
  initial: ReadonlyArray<string>;
  draft: string;
  group: Group | null;
}) {
  const botMap = useActivity((s) => s.bots);
  const bots = useMemo(
    () => Object.values(botMap).sort((a, b) => a.name.localeCompare(b.name)),
    [botMap],
  );
  const [memberIds, setMemberIds] = useState(initial);
  const [name, setName] = useState(group?.name ?? "");
  const [description, setDescription] = useState(group?.description ?? "");
  const [avatar, setAvatar] = useState<Avatar | null>(group?.avatar ?? null);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const members = memberIds.flatMap((id) => botMap[id] ?? []);
  const full = members.length >= MAX_GROUP_BOTS;
  const toggle = (id: string) =>
    setMemberIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : full ? ids : [...ids, id],
    );
  const q = query.trim().toLowerCase();
  const shown = q ? bots.filter((b) => b.name.toLowerCase().includes(q)) : bots;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || members.length === 0) return;
    setSaving(true);
    setError(null);
    const input = {
      name: name.trim(),
      description: description.trim(),
      avatar,
      memberIds: members.map((b) => b.id),
    };
    try {
      if (group) await updateGroup(group, input);
      else {
        const created = await createGroup(input);
        if (draft) setDraft(created.id, draft);
        requestAnimationFrame(focusComposer);
      }
      closeGroupDialog();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={group ? "Group settings" : "New group chat"}
      center
      onClose={closeGroupDialog}
      className="max-h-[min(92dvh,720px)] sm:max-w-[440px]"
      footer={
        <>
          {error ? <p className="w-full text-[14px] text-red">{error}</p> : null}
          <Button className="flex-1" onClick={closeGroupDialog}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="flex-1"
            type="submit"
            form="group-form"
            loading={saving}
            disabled={members.length === 0}
          >
            {group ? "Save" : "Create group chat"}
          </Button>
        </>
      }
    >
      <form id="group-form" onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col items-center gap-2 pb-1">
          {avatar ? (
            <BlobAvatar avatar={avatar} size={96} state="idle" seed="group" />
          ) : (
            <AvatarCluster members={members} size={96} />
          )}
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="tonal"
              onClick={() => {
                if (!avatar) setAvatar({ shape: "orbit", color: "blue" });
                setPicking(!picking || !avatar);
              }}
            >
              {picking && avatar ? "Done" : "Change avatar"}
            </Button>
            {avatar ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setAvatar(null);
                  setPicking(false);
                }}
              >
                Use the bots' avatars
              </Button>
            ) : null}
          </div>
        </div>
        {picking && avatar ? <AvatarPicker value={avatar} onChange={setAvatar} /> : null}
        <Field label="Name">
          <input
            className={inputClass}
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={nameList(members.map((b) => b.name)) || "Optional"}
            autoComplete="off"
            data-autofocus={group ? true : undefined}
          />
        </Field>
        <div role="group" aria-label="Bots" className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between px-3.5 text-[13px] leading-[18px] text-ink-60">
            <span>Bots</span>
            <span className={cx("text-ink-40", full && "text-ink-60")}>
              {full ? `${MAX_GROUP_BOTS} is the most` : `${members.length} picked`}
            </span>
          </div>
          <div className="rounded-2xl bg-card p-1 shadow-[inset_0_0_0_1px_var(--line-strong)]">
            {bots.length > 8 ? (
              <div className="relative mx-1 mt-1 mb-1 flex h-8 items-center">
                <Search className="pointer-events-none absolute left-2 size-3.5 text-ink-40" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    if (shown[0] && q) {
                      toggle(shown[0].id);
                      setQuery("");
                    }
                  }}
                  placeholder="Search bots"
                  aria-label="Search bots"
                  className="h-full w-full rounded-lg bg-transparent pl-8 text-[14px] outline-none placeholder:text-ink-40"
                />
              </div>
            ) : null}
            <div className="max-h-[264px] overflow-y-auto">
              {shown.map((bot) => (
                <PickRow
                  key={bot.id}
                  bot={bot}
                  picked={memberIds.includes(bot.id)}
                  disabled={full && !memberIds.includes(bot.id)}
                  onToggle={() => toggle(bot.id)}
                />
              ))}
              {shown.length === 0 ? (
                <p className="px-2.5 py-3 text-[14px] text-ink-60">
                  {q ? "No bot by that name." : "You have no bots yet."}
                </p>
              ) : null}
            </div>
            {bots.length < 2 ? (
              <button
                type="button"
                onClick={() => {
                  closeGroupDialog();
                  setCreateBotOpen(true);
                }}
                className="flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-[14px] text-ink-60 transition-colors hover:bg-hover hover:text-ink"
              >
                <span className="grid size-7 place-items-center">
                  <Plus className="size-4" />
                </span>
                Create more bots to add them here
              </button>
            ) : null}
          </div>
        </div>
        <Field label="What it's for" hint="Optional. Its bots read this.">
          <textarea
            className={cx(textareaClass, "min-h-[64px]")}
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Planning the trip: ideas, prices and bookings."
          />
        </Field>
        <p className="px-3.5 text-[13px] leading-[18px] text-ink-40">
          Every bot reads each message and answers when it has something to add, so group chats use
          more of your usage.
        </p>
      </form>
    </Dialog>
  );
}

function PickRow({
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
  const about = bot.instructions.trim().split("\n")[0] ?? "";
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={picked}
      aria-label={bot.name}
      disabled={disabled}
      onClick={onToggle}
      className="avatar-host flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors duration-100 hover:bg-hover disabled:opacity-40 disabled:hover:bg-transparent"
    >
      <BlobAvatar avatar={bot.avatar} size={28} state="idle" seed={bot.id} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] leading-[20px]">{bot.name}</span>
        {about ? (
          <span className="block truncate text-[13px] leading-[18px] text-ink-60">{about}</span>
        ) : null}
      </span>
      <span
        aria-hidden
        className={cx(
          "grid size-5 shrink-0 place-items-center rounded-full transition-colors",
          picked ? "bg-accent text-white" : "shadow-[inset_0_0_0_1.5px_var(--ink-30)]",
        )}
      >
        {picked ? <Check className="size-3 [stroke-width:2.5]" /> : null}
      </span>
    </button>
  );
}
