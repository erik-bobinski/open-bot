import type { Bot, MemoryNote } from "@open-bot/contracts";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import {
  Button,
  cx,
  IconButton,
  PageSection,
  SECTION_ACTION,
  Spinner,
  textareaClass,
} from "../../components/ui.tsx";
import { errorText } from "@open-bot/client/state/actions";
import { useBotMemory } from "@open-bot/client/state/knowledge";
import { toast } from "@open-bot/client/state/toast";

const MAX_BODY = 500;
const CARD =
  "flex flex-col rounded-2xl bg-card shadow-[inset_0_0_0_1px_var(--line-strong)] [&>*+*]:shadow-[inset_0_1px_0_var(--line)]";

/**
 * The Knowledge tab, over the bot's memory: Profile is what every bot knows about you,
 * Rules are this bot's own notes. Bots keep both up to date as you chat; you can add, edit and
 * remove notes here.
 */
export function KnowledgeTab({ bot }: { bot: Bot }) {
  const memory = useBotMemory(bot.id);
  return (
    <div className="flex flex-col gap-6">
      <p className="pr-1 pl-3.5 text-[14px] leading-[20px] text-ink-60">
        {bot.name} remembers what matters across chats and saves notes here as you talk. Ask it
        "what do you remember?" or "forget that", or change them below.
      </p>
      {memory.error ? <p className="pl-3.5 text-[14px] text-red">{memory.error}</p> : null}
      <NoteSection
        title="Profile"
        hint="About you. Every bot sees these."
        empty="Nothing about you yet"
        notes={memory.profile}
        onAdd={(body) => memory.save(body, true)}
        onUpdate={memory.update}
        onForget={memory.forget}
      />
      <NoteSection
        title="Rules"
        hint={`${bot.name}'s own notes: preferences, standing rules, decisions.`}
        empty="No rules yet"
        notes={memory.rules}
        onAdd={(body) => memory.save(body, false)}
        onUpdate={memory.update}
        onForget={memory.forget}
      />
    </div>
  );
}

function NoteSection({
  title,
  hint,
  empty,
  notes,
  onAdd,
  onUpdate,
  onForget,
}: {
  title: string;
  hint: string;
  empty: string;
  notes: ReadonlyArray<MemoryNote> | null;
  onAdd: (body: string) => Promise<unknown>;
  onUpdate: (id: string, body: string) => Promise<unknown>;
  onForget: (id: string) => Promise<unknown>;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <PageSection
      title={title}
      footnote={hint}
      action={
        <button type="button" onClick={() => setAdding(true)} className={SECTION_ACTION}>
          <Plus className="size-3 [stroke-width:1.75]" /> Add
        </button>
      }
    >
      <div className={CARD}>
        {adding ? (
          <NoteEditor
            initial=""
            placeholder={
              title === "Profile"
                ? "e.g. I live in Lisbon"
                : "e.g. Always reply in short bullet points"
            }
            onCancel={() => setAdding(false)}
            onSave={async (body) => {
              await onAdd(body);
              setAdding(false);
            }}
          />
        ) : null}
        {notes === null ? (
          <div className="flex justify-center py-5 text-ink-40">
            <Spinner />
          </div>
        ) : notes.length === 0 && !adding ? (
          <div className="flex min-h-14 items-center justify-center px-3.5 text-[15px] leading-[22px] text-ink-60">
            {empty}
          </div>
        ) : (
          notes.map((note) => (
            <NoteRow key={note.id} note={note} onUpdate={onUpdate} onForget={onForget} />
          ))
        )}
      </div>
    </PageSection>
  );
}

function NoteRow({
  note,
  onUpdate,
  onForget,
}: {
  note: MemoryNote;
  onUpdate: (id: string, body: string) => Promise<unknown>;
  onForget: (id: string) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  if (editing) {
    return (
      <NoteEditor
        initial={note.body}
        onCancel={() => setEditing(false)}
        onSave={async (body) => {
          await onUpdate(note.id, body);
          setEditing(false);
        }}
      />
    );
  }
  return (
    <div className="group flex min-h-14 items-start gap-3 px-3.5 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[15px] leading-[22px] break-words">{note.body}</div>
        <div className="mt-0.5 text-[14px] leading-[20px] text-ink-60">
          {new Date(note.updatedAt).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </div>
      </div>
      <div
        className={cx(
          "-my-1 flex shrink-0 gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100",
          busy && "opacity-100",
        )}
      >
        <IconButton label="Edit" onClick={() => setEditing(true)}>
          <Pencil className="size-3.5 [stroke-width:1.75]" />
        </IconButton>
        <IconButton
          label="Forget"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            onForget(note.id)
              .catch((e: unknown) => toast(errorText(e)))
              .finally(() => setBusy(false));
          }}
        >
          <Trash2 className="size-3.5 [stroke-width:1.75]" />
        </IconButton>
      </div>
    </div>
  );
}

function NoteEditor({
  initial,
  placeholder,
  onCancel,
  onSave,
}: {
  initial: string;
  placeholder?: string;
  onCancel: () => void;
  onSave: (body: string) => Promise<void>;
}) {
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    setError(null);
    onSave(text.trim())
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setSaving(false));
  };
  return (
    <div className="flex flex-col gap-2 p-2">
      <textarea
        autoFocus
        value={text}
        maxLength={MAX_BODY}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
        className={cx(textareaClass, "min-h-[72px]")}
      />
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate text-[13px] text-red">{error}</span>
        <span className="text-[13px] text-ink-40">
          {text.length}/{MAX_BODY}
        </span>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" loading={saving} disabled={!text.trim()} onClick={save}>
          Save
        </Button>
      </div>
    </div>
  );
}
