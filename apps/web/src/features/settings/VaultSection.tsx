import type { VaultItem, VaultItemInput, VaultKind } from "@open-bot/contracts";
import { ChevronDown, ChevronRight, Eye, EyeOff, Globe, KeyRound } from "lucide-react";
import { useEffect, useState } from "react";

import { Menu, type MenuAnchor } from "../../components/Menu.tsx";
import {
  Button,
  ConfirmDialog,
  cx,
  Dialog,
  Field,
  GroupLabel,
  IconButton,
  inputClass,
  Spinner,
  textareaClass,
  Toggle,
} from "../../components/ui.tsx";
import { call } from "@open-bot/client/rpc/gateway";
import { relativeTime } from "@open-bot/client/lib/time";
import { errorText } from "@open-bot/client/state/actions";
import { toast } from "@open-bot/client/state/toast";

const CARD =
  "flex flex-col rounded-2xl bg-card shadow-[inset_0_0_0_1px_var(--line-strong)] [&>*+*]:shadow-[inset_0_1px_0_var(--line)]";

type Filter = "all" | VaultKind;

const hostOf = (url: string) => {
  try {
    return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(
      /^www\./,
      "",
    );
  } catch {
    return url;
  }
};

/** Editing an item, or adding one of a kind. */
type Editing = { readonly item: VaultItem } | { readonly kind: VaultKind };

/**
 * The Vault: logins and secrets bots use without seeing them. A bot gets a
 * value as a private file for the command that needs it (vault_use); every use shows in the chat,
 * and asks first unless the item says bots can use it without asking.
 */
export function VaultSection() {
  const [items, setItems] = useState<ReadonlyArray<VaultItem> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const load = () =>
    call((c) => c["vault.list"]())
      .then((list) => {
        setItems(list);
        setError(null);
      })
      .catch((e: unknown) => setError(errorText(e)));
  useEffect(() => {
    void load();
  }, []);

  const logins = items?.filter((i) => i.kind === "login") ?? [];
  const secrets = items?.filter((i) => i.kind === "secret") ?? [];
  // Vault: kind filters with counts on the left, Add item on the right.
  const filters: ReadonlyArray<readonly [Filter, string, number]> = [
    ["all", "All", items?.length ?? 0],
    ["login", "Logins", logins.length],
    ["secret", "Secrets", secrets.length],
  ];
  return (
    <>
      <div className="mb-4 flex items-center gap-3 pl-2">
        <div role="radiogroup" aria-label="Show" className="flex min-w-0 flex-1 flex-wrap gap-0.5">
          {items && items.length
            ? filters.map(([id, label, count]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={filter === id}
                  onClick={() => setFilter(id)}
                  className={cx(
                    "flex h-[26px] items-center gap-1 rounded-full px-2 text-[14px] leading-[20px] transition-colors",
                    filter === id
                      ? "bg-field text-ink"
                      : "text-ink-60 hover:bg-hover hover:text-ink",
                  )}
                >
                  <span className="font-medium">{label}</span>
                  <span className="text-ink-40">{count}</span>
                </button>
              ))
            : null}
        </div>
        <Button
          variant="primary"
          className="pr-2 pl-3"
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right, y: r.bottom + 4, alignRight: true });
          }}
        >
          Add item
          <ChevronDown className="size-3.5 [stroke-width:1.75]" />
        </Button>
      </div>
      {menu ? (
        <Menu
          label="Add to the vault"
          anchor={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: "Login", icon: Globe, onSelect: () => setEditing({ kind: "login" }) },
            { label: "Secret", icon: KeyRound, onSelect: () => setEditing({ kind: "secret" }) },
          ]}
        />
      ) : null}
      {error ? <p className="mb-3 pl-3.5 text-[14px] text-red">{error}</p> : null}
      {!items ? (
        error ? null : (
          <div className="flex justify-center py-6 text-ink-40">
            <Spinner />
          </div>
        )
      ) : items.length === 0 ? (
        <div className={cx(CARD, "items-center px-6 py-8 text-center")}>
          <KeyRound className="mb-2 size-6 text-ink-40 [stroke-width:1.5]" />
          <div className="text-[15px] font-medium">Nothing in the vault yet</div>
          <p className="mt-1 max-w-[340px] text-[14px] leading-[20px] text-ink-60">
            Add a website login, or a secret such as an API token, and your bots will use it instead
            of asking you for it.
          </p>
        </div>
      ) : (
        <>
          {logins.length && filter !== "secret" ? (
            <ItemGroup title="Logins" items={logins} onOpen={setEditing} />
          ) : null}
          {secrets.length && filter !== "login" ? (
            <ItemGroup title="Secrets" items={secrets} onOpen={setEditing} />
          ) : null}
          {(filter === "login" && !logins.length) || (filter === "secret" && !secrets.length) ? (
            <div
              className={cx(CARD, "min-h-14 items-center justify-center text-[15px] text-ink-60")}
            >
              {filter === "login" ? "No logins yet" : "No secrets yet"}
            </div>
          ) : null}
        </>
      )}
      <p className="mt-3 pr-1 pl-3.5 text-[14px] leading-[20px] text-ink-60">
        Logins and secrets your bots can use without seeing them. A bot gets a value as a private
        file for the command that needs it, never in the chat. Every use shows in the chat, and asks
        you first unless you turn on <i>Bots can use without asking</i>.
      </p>
      {editing ? (
        <VaultEditor
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      ) : null}
    </>
  );
}

function ItemGroup({
  title,
  items,
  onOpen,
}: {
  title: string;
  items: ReadonlyArray<VaultItem>;
  onOpen: (editing: Editing) => void;
}) {
  return (
    <>
      <GroupLabel>{title}</GroupLabel>
      <div className={CARD}>
        {items.map((item) => {
          const Icon = item.kind === "login" ? Globe : KeyRound;
          const detail = [
            item.kind === "login" ? item.username || hostOf(item.url) : "Secret",
            item.autoUse ? "Bots use without asking" : "Asks first",
            item.lastUsedAt ? `used ${relativeTime(item.lastUsedAt)}` : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpen({ item })}
              className="flex min-h-14 items-center gap-3 px-3.5 py-2.5 text-left transition-colors duration-100 first:rounded-t-2xl last:rounded-b-2xl hover:bg-elevated-hover"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-field">
                <Icon className="size-4 text-ink-60 [stroke-width:1.5]" />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={cx(
                    "block truncate text-[15px] leading-[22px] font-medium",
                    item.kind === "secret" && "font-mono text-[14px]",
                  )}
                >
                  {item.name}
                </span>
                <span className="block truncate text-[14px] leading-[20px] text-ink-60">
                  {detail}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-ink-40" aria-hidden />
            </button>
          );
        })}
      </div>
    </>
  );
}

function VaultEditor({
  editing,
  onClose,
  onSaved,
}: {
  editing: Editing;
  onClose: () => void;
  onSaved: () => void;
}) {
  const existing = "item" in editing ? editing.item : null;
  const kind = existing?.kind ?? ("kind" in editing ? editing.kind : "secret");
  const [name, setName] = useState(existing?.name ?? "");
  const [url, setUrl] = useState(existing?.url ?? "");
  const [username, setUsername] = useState(existing?.username ?? "");
  const [secret, setSecret] = useState("");
  // Null: keep the saved notes (they're hidden with the secret until revealed).
  const [notes, setNotes] = useState<string | null>(existing ? null : "");
  const [autoUse, setAutoUse] = useState(existing?.autoUse ?? false);
  const [shown, setShown] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isLogin = kind === "login";
  const secretLabel = isLogin ? "Password" : "Value";

  /** The eye: show what's typed, and for a saved item fetch the saved value (and notes). */
  const toggleShown = async () => {
    if (shown) return setShown(false);
    if (existing && !secret && existing.hasSecret) {
      setRevealing(true);
      try {
        const saved = await call((c) => c["vault.reveal"]({ id: existing.id }));
        setSecret(saved.secret);
        if (notes === null) setNotes(saved.notes);
      } catch (e) {
        setError(errorText(e));
        return;
      } finally {
        setRevealing(false);
      }
    }
    setShown(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    const input: VaultItemInput = { kind, name, url, username, secret, notes, autoUse };
    try {
      await call((c) => c["vault.save"]({ id: existing?.id ?? null, input }));
      toast(existing ? `Saved ${name.trim()}.` : `Added ${name.trim()} to the vault.`);
      onSaved();
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  };

  const [confirming, setConfirming] = useState(false);
  const remove = async () => {
    if (!existing) return;
    setDeleting(true);
    try {
      await call((c) => c["vault.delete"]({ id: existing.id }));
      toast(`Deleted ${existing.name}.`);
      onSaved();
    } catch (e) {
      setError(errorText(e));
      setDeleting(false);
    }
  };

  const title = existing
    ? `Edit ${isLogin ? "login" : "secret"}`
    : isLogin
      ? "Add a login"
      : "Add a secret";
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          {existing ? (
            <Button variant="danger" disabled={saving} onClick={() => setConfirming(true)}>
              Delete
            </Button>
          ) : null}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={deleting || !name.trim() || (!existing && !secret)}
            onClick={save}
          >
            {existing ? "Save" : "Add"}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && (existing || secret)) void save();
        }}
      >
        <Field
          label="Name"
          hint={
            isLogin
              ? "What bots ask for, e.g. GitHub."
              : "Like an environment variable, e.g. GITHUB_TOKEN."
          }
        >
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={isLogin ? "GitHub" : "GITHUB_TOKEN"}
            spellCheck={false}
            className={cx(inputClass, !isLogin && "font-mono text-[14px]")}
          />
        </Field>
        {isLogin ? (
          <>
            <Field label="Website">
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://github.com/login"
                spellCheck={false}
                className={inputClass}
              />
            </Field>
            <Field label="Username or email">
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className={inputClass}
              />
            </Field>
          </>
        ) : null}
        <Field
          label={secretLabel}
          hint={
            existing?.hasSecret
              ? `Saved. Leave it empty to keep the saved ${secretLabel.toLowerCase()}.`
              : undefined
          }
        >
          <span className="relative flex">
            <input
              type={shown ? "text" : "password"}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={existing?.hasSecret ? "••••••••" : ""}
              autoComplete="new-password"
              spellCheck={false}
              className={cx(inputClass, "pr-10 font-mono text-[14px]")}
            />
            <IconButton
              label={
                shown ? `Hide ${secretLabel.toLowerCase()}` : `Show ${secretLabel.toLowerCase()}`
              }
              className="absolute top-1 right-1"
              disabled={revealing}
              onClick={() => void toggleShown()}
            >
              {revealing ? (
                <Spinner className="size-3.5" />
              ) : shown ? (
                <EyeOff className="size-4 [stroke-width:1.5]" />
              ) : (
                <Eye className="size-4 [stroke-width:1.5]" />
              )}
            </IconButton>
          </span>
        </Field>
        <Field
          label="Notes"
          hint={
            notes === null && existing?.hasNotes
              ? "Saved notes stay hidden until you show the value; typing here replaces them."
              : "Bots get notes as a file with the value, e.g. recovery codes or which account it is."
          }
        >
          <textarea
            value={notes ?? ""}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={notes === null && existing?.hasNotes ? "••••••••" : ""}
            className={cx(textareaClass, "min-h-[72px]")}
          />
        </Field>
        <div className="flex items-center gap-3 rounded-2xl bg-card px-4 py-3 shadow-[inset_0_0_0_1px_var(--ink-10)]">
          <div className="min-w-0 flex-1">
            <div className="text-[15px] leading-[22px] font-medium">
              Bots can use without asking
            </div>
            <div className="mt-0.5 text-[14px] leading-[20px] text-ink-60">
              Off: you approve each use in the chat.
            </div>
          </div>
          <Toggle checked={autoUse} onChange={setAutoUse} label="Bots can use without asking" />
        </div>
        {error ? <p className="text-[14px] text-red">{error}</p> : null}
        <button type="submit" hidden />
      </form>
      {confirming && existing ? (
        <ConfirmDialog
          title={`Delete ${existing.name}?`}
          confirmLabel="Delete"
          busy={deleting}
          error={error}
          onConfirm={() => void remove()}
          onClose={() => setConfirming(false)}
        >
          Bots won't be able to use it anymore.
        </ConfirmDialog>
      ) : null}
    </Dialog>
  );
}
