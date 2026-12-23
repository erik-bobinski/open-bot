import type { AppConnection, AppInput } from "@open-bot/contracts";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Folder,
  Globe,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { APP_LOGOS, logoInk } from "@open-bot/client/appLogos";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import {
  Button,
  cx,
  Field,
  ICON,
  IconButton,
  inputClass,
  Spinner,
  textareaClass,
  Toggle,
  useEscape,
  useFocusTrap,
} from "../../components/ui.tsx";
import { Select } from "../../components/Select.tsx";
import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import {
  APP_CATALOG,
  APP_CATEGORIES,
  catalogApp,
  checkApp,
  fieldValue,
  inputFromApp,
  newAppInput,
  removeApp,
  saveApp,
  useApps,
  useAppsLoaded,
  withField,
  type AppCategory,
  type CatalogApp,
} from "@open-bot/client/apps";
import { errorText } from "@open-bot/client/state/actions";
import { sortBots, useActivity } from "@open-bot/client/state/activity";
import { toast } from "@open-bot/client/state/toast";
import { setAppsOpen, setCreateBotOpen, useUi } from "../../state/ui.ts";

const toolCount = (n: number) => (n === 1 ? "1 tool" : `${n} tools`);

type View =
  | { readonly kind: "browse" }
  | { readonly kind: "connected" }
  | { readonly kind: "edit"; readonly id: string | null; readonly input: AppInput };

export function ConnectAppsHost() {
  const open = useUi((s) => s.appsOpen);
  return open ? <ConnectAppsDialog /> : null;
}

/** Connect apps: a catalog of MCP servers every bot can use, and the connected ones. */
function ConnectAppsDialog() {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ kind: "browse" });
  const close = () => setAppsOpen(false);
  useFocusTrap(ref);
  useEscape(() => (view.kind === "browse" ? close() : setView({ kind: "browse" })));
  const apps = useAppsLoaded();

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-overlay dialog-frame"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Connect apps"
        tabIndex={-1}
        className="relative flex h-full w-full max-w-[900px] animate-pop-in flex-col overflow-hidden bg-panel shadow-modal outline-none sm:max-h-[700px] sm:rounded-[20px]"
      >
        <div className="absolute top-2.5 right-2.5 z-10">
          <IconButton label="Close" className="size-8" onClick={close}>
            <X className="size-5 [stroke-width:1.5]" />
          </IconButton>
        </div>
        {view.kind === "browse" ? (
          <Browse
            apps={apps}
            onConnected={() => setView({ kind: "connected" })}
            onPick={(entry) => setView({ kind: "edit", id: null, input: newAppInput(entry) })}
          />
        ) : view.kind === "connected" ? (
          <Connected
            apps={apps}
            onBack={() => setView({ kind: "browse" })}
            onEdit={(app) => setView({ kind: "edit", id: app.id, input: inputFromApp(app) })}
          />
        ) : (
          <Editor
            key={view.id ?? "new"}
            id={view.id}
            initial={view.input}
            onBack={() => setView({ kind: apps?.length ? "connected" : "browse" })}
            onSaved={() => setView({ kind: "connected" })}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The app's mark on its brand colour (Simple Icons), else a letter tile. */
export function AppIcon({
  input,
  size = 40,
}: {
  input: Pick<AppInput, "name" | "catalogId">;
  size?: number;
}) {
  const entry = catalogApp(input.catalogId);
  const logo = input.catalogId ? APP_LOGOS[input.catalogId] : undefined;
  const Generic =
    input.catalogId === "filesystem" ? Folder : input.catalogId === "fetch" ? Globe : null;
  const background = logo?.hex ?? entry?.color ?? "linear-gradient(135deg, #5b5b66, #2b2b33)";
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center font-semibold text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)]"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.28,
        fontSize: size * 0.42,
        background,
      }}
    >
      {logo ? (
        <svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56} fill={logoInk(logo.hex)}>
          <path d={logo.path} />
        </svg>
      ) : Generic ? (
        <Generic style={{ width: size * 0.52, height: size * 0.52 }} strokeWidth={1.75} />
      ) : (
        (input.name.trim()[0] ?? "?").toUpperCase()
      )}
    </span>
  );
}

/** Overlay header: a 17px title; inner pages get a "‹ Back" pill above it. */
function Header({
  title,
  back,
  right,
}: {
  title: string;
  back?: { label: string; onClick: () => void };
  right?: ReactNode;
}) {
  return (
    <div className={cx("relative shrink-0 px-8 pb-5 max-sm:px-4", back ? "pt-[66px]" : "pt-14")}>
      {back ? (
        <button
          type="button"
          onClick={back.onClick}
          className="absolute top-[15px] left-3 flex h-7 items-center gap-0.5 rounded-full pr-2.5 pl-1.5 text-[14px] leading-[20px] text-ink-60 transition-colors hover:bg-hover hover:text-ink"
        >
          <ChevronLeft className="size-4 [stroke-width:1.5]" />
          {back.label}
        </button>
      ) : null}
      <div className="flex min-h-6 items-center gap-3">
        <h2 className="min-w-0 flex-1 truncate text-[18px] leading-[26px] font-medium">{title}</h2>
        {right}
      </div>
    </div>
  );
}

function Browse({
  apps,
  onConnected,
  onPick,
}: {
  apps: ReadonlyArray<AppConnection> | null;
  onConnected: () => void;
  onPick: (entry?: CatalogApp) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<AppCategory | "all">("all");
  const connected = new Set((apps ?? []).map((a) => a.catalogId));
  const q = query.trim().toLowerCase();
  const shown = APP_CATALOG.filter(
    (a) =>
      (category === "all" || a.category === category) &&
      (!q || `${a.name} ${a.description} ${a.category}`.toLowerCase().includes(q)),
  );
  const groups = APP_CATEGORIES.map((c) => ({
    c,
    items: shown.filter((a) => a.category === c),
  })).filter((g) => g.items.length);
  return (
    <>
      <Header
        title="Connect apps"
        right={
          apps?.length ? (
            <button
              type="button"
              onClick={onConnected}
              className="flex h-7 items-center gap-2 rounded-lg pr-2 pl-1 text-[13px] leading-[18px] text-ink-60 transition-colors hover:bg-hover hover:text-ink"
            >
              <span className="flex -space-x-1">
                {apps.slice(0, 3).map((a) => (
                  <AppIcon key={a.id} input={a} size={20} />
                ))}
              </span>
              {apps.length} connected
              <ChevronRight className="size-3.5 [stroke-width:1.75]" />
            </button>
          ) : null
        }
      />
      <div className="flex shrink-0 flex-col gap-3 px-8 pb-5 max-sm:px-4">
        <div className="flex items-center gap-2">
          <div className="focus-ring-within relative flex h-8 min-w-0 flex-1 items-center rounded-full border border-line bg-elevated">
            <Search className="pointer-events-none absolute left-2.5 size-4 text-ink-60 [stroke-width:1.5]" />
            <input
              autoFocus
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search apps"
              aria-label="Search apps"
              className="h-full w-full min-w-0 bg-transparent pr-3 pl-8 text-[15px] outline-none placeholder:text-ink-40 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setAppsOpen(false);
              setCreateBotOpen(true);
            }}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-line bg-elevated pr-2.5 pl-1.5 text-[14px] leading-[20px] transition-colors hover:bg-elevated-hover"
          >
            <BlobAvatar avatar={{ shape: "cat", color: "white" }} size={20} state="still" />
            Bot templates
            <ArrowUpRight className="size-3.5 text-ink-60 [stroke-width:1.75]" />
          </button>
        </div>
        <div className="flex gap-2 overflow-x-auto" role="radiogroup" aria-label="Category">
          {(["all", ...APP_CATEGORIES] as const).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={category === c}
              onClick={() => setCategory(c)}
              className={cx(
                "h-7 shrink-0 rounded-full px-2.5 text-[14px] leading-[20px] font-medium whitespace-nowrap transition-colors",
                category === c
                  ? "bg-primary text-primary-fg"
                  : "bg-field text-ink hover:bg-pressed",
              )}
            >
              {c === "all" ? "All" : c}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-8 max-sm:px-4">
        {groups.map(({ c, items }) => (
          <section key={c} className="mt-4 first:mt-0">
            <h3 className="pt-2 pb-1.5 text-[15px] leading-[22px] font-medium">{c}</h3>
            <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
              {items.map((entry) => (
                <div key={entry.id} className="flex items-center gap-2.5 py-3">
                  <AppIcon input={{ name: entry.name, catalogId: entry.id }} size={38} />
                  <div className="min-w-0 flex-1 text-[14px] leading-[20px]">
                    <div className="truncate font-medium">{entry.name}</div>
                    <div className="truncate text-ink-60" title={entry.description}>
                      {entry.description}
                    </div>
                  </div>
                  {connected.has(entry.id) ? (
                    <button
                      type="button"
                      onClick={onConnected}
                      className="shrink-0 px-1 text-[13px] leading-[18px] text-ink-40 hover:text-ink"
                    >
                      Connected
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onPick(entry)}
                      aria-label={`Connect ${entry.name}`}
                      className="h-6 shrink-0 rounded-full bg-field px-2 text-[13px] leading-[18px] transition-colors hover:bg-pressed"
                    >
                      Connect
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        ))}
        {groups.length === 0 ? (
          <p className="py-8 text-center text-[15px] text-ink-60">No apps match “{query}”.</p>
        ) : null}
        <button
          type="button"
          onClick={() => onPick()}
          className="mt-6 flex w-full items-center gap-2.5 rounded-2xl bg-card px-3.5 py-3 text-left shadow-[inset_0_0_0_1px_var(--line-strong)] transition-colors hover:bg-elevated-hover"
        >
          <span className="grid size-[38px] place-items-center rounded-[10px] border border-line-strong text-ink-60">
            <Plus className={ICON} />
          </span>
          <span className="min-w-0 flex-1 text-[14px] leading-[20px]">
            <span className="block font-medium">Custom app</span>
            <span className="block text-ink-60">
              Any MCP server: a command on the gateway, or a URL.
            </span>
          </span>
        </button>
      </div>
    </>
  );
}

function Connected({
  apps,
  onBack,
  onEdit,
}: {
  apps: ReadonlyArray<AppConnection> | null;
  onBack: () => void;
  onEdit: (app: AppConnection) => void;
}) {
  const checks = useApps((s) => s.checks);
  const bots = useActivity((s) => s.bots);
  return (
    <>
      <Header title="Connected apps" back={{ label: "Connect apps", onClick: onBack }} />
      <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-8 max-sm:px-4">
        <p className="mb-4 pl-3.5 text-[14px] leading-[20px] text-ink-60">
          Bots get these apps' tools next to their own. A chat picks up changes at its next message.
        </p>
        {apps === null ? (
          <div className="flex justify-center py-8 text-ink-40">
            <Spinner />
          </div>
        ) : apps.length === 0 ? (
          <p className="py-8 text-center text-[15px] text-ink-60">No apps yet.</p>
        ) : (
          <div className="flex flex-col rounded-2xl bg-card px-3.5 shadow-[inset_0_0_0_1px_var(--line-strong)] [&>*+*]:shadow-[inset_0_1px_0_var(--line)]">
            {apps.map((app) => {
              const check = checks[app.id];
              const scope =
                app.botIds === null
                  ? "All bots"
                  : app.botIds
                      .map((id) => bots[id]?.name)
                      .filter(Boolean)
                      .join(", ") || "No bots";
              return (
                <div key={app.id} className="flex min-h-14 items-center gap-3 py-3">
                  <button
                    type="button"
                    onClick={() => onEdit(app)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <AppIcon input={app} size={38} />
                    <span className="min-w-0 flex-1 text-[14px] leading-[20px]">
                      <span className="block truncate font-medium">{app.name}</span>
                      <span className="block truncate text-ink-60">
                        {scope}
                        {check === "checking"
                          ? " · checking…"
                          : check
                            ? check.ok
                              ? ` · ${toolCount(check.tools.length)}`
                              : ` · ${check.error ?? "didn't start"}`
                            : ""}
                      </span>
                    </span>
                  </button>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={check === "checking"}
                    onClick={() => void checkApp(app.id)}
                    aria-label={`Check ${app.name}`}
                  >
                    Check
                  </Button>
                  <Toggle
                    label={`${app.name} on`}
                    checked={app.enabled}
                    onChange={(enabled) =>
                      void saveApp(app.id, { ...inputFromApp(app), enabled }).catch((e: unknown) =>
                        toast(errorText(e)),
                      )
                    }
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

function Editor({
  id,
  initial,
  onBack,
  onSaved,
}: {
  id: string | null;
  initial: AppInput;
  onBack: () => void;
  onSaved: () => void;
}) {
  const entry = catalogApp(initial.catalogId);
  const [input, setInput] = useState(initial);
  const [advanced, setAdvanced] = useState(!entry);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const botMap = useActivity((s) => s.bots);
  const bots = useMemo(() => sortBots(Object.values(botMap)), [botMap]);
  const set = (patch: Partial<AppInput>) => setInput((i) => ({ ...i, ...patch }));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const app = await saveApp(id, input);
      const check = await checkApp(app.id);
      if (check.ok) toast(`${app.name} is connected: ${toolCount(check.tools.length)}.`);
      else toast(`${app.name} saved, but it didn't start: ${check.error ?? "unknown error"}`);
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Header
        title={id ? input.name || "App" : `Connect ${entry?.name ?? "an app"}`}
        back={{ label: "Back", onClick: onBack }}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-6 max-sm:px-4">
        <div className="mx-auto flex max-w-[560px] flex-col gap-4">
          <div className="flex items-center gap-3">
            <AppIcon input={input} size={48} />
            <p className="min-w-0 flex-1 text-[14px] leading-[20px] text-ink-60">
              {entry?.description ??
                "Any MCP server: a command the gateway runs, or a URL it talks to."}
            </p>
          </div>
          <Field label="Name">
            <input
              className={inputClass}
              value={input.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </Field>
          {entry?.fields.map((field) => (
            <Field
              key={`${field.to}-${field.label}`}
              label={field.label}
              hint={field === entry.fields.at(-1) ? entry.help : undefined}
            >
              <input
                className={cx(inputClass, "font-mono text-[14px]")}
                type={"secret" in field && field.secret ? "password" : "text"}
                autoComplete="off"
                placeholder={field.placeholder}
                value={fieldValue(input, field)}
                onChange={(e) => setInput((i) => withField(i, field, e.target.value))}
              />
            </Field>
          ))}
          <Field label="Bots">
            <Select
              value={input.botIds === null ? "all" : "some"}
              onChange={(who) => set({ botIds: who === "all" ? null : (input.botIds ?? []) })}
              options={[
                { value: "all", label: "Every bot" },
                { value: "some", label: "Only the bots I choose" },
              ]}
            />
          </Field>
          {input.botIds !== null ? (
            <div className="flex flex-wrap gap-1.5">
              {bots.map((bot) => {
                const on = input.botIds?.includes(bot.id) ?? false;
                return (
                  <button
                    key={bot.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      set({
                        botIds: on
                          ? (input.botIds ?? []).filter((x) => x !== bot.id)
                          : [...(input.botIds ?? []), bot.id],
                      })
                    }
                    className={cx(
                      "flex h-8 items-center gap-1.5 rounded-full pr-3 pl-1 text-[14px] transition-colors",
                      on ? "bg-primary text-primary-fg" : "bg-field hover:bg-pressed",
                    )}
                  >
                    <BlobAvatar avatar={bot.avatar} size={22} state="still" seed={bot.id} />
                    {bot.name}
                  </button>
                );
              })}
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setAdvanced(!advanced)}
            className="self-start pl-3.5 text-[14px] text-ink-60 hover:text-ink"
          >
            {advanced ? "Hide details" : "Show command and settings…"}
          </button>
          {advanced ? <Advanced input={input} set={set} /> : null}
          {error ? <p className="text-[14px] text-red">{error}</p> : null}
          <div className="flex items-center gap-2 pt-1">
            {id ? (
              <Button
                variant="danger"
                onClick={() =>
                  void removeApp(id)
                    .then(onBack)
                    .catch((e: unknown) => setError(errorText(e)))
                }
              >
                <Trash2 className="size-3.5" /> Remove
              </Button>
            ) : null}
            <div className="flex-1" />
            <Button variant="ghost" onClick={onBack}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} onClick={() => void save()}>
              {id ? "Save" : "Connect"}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}

const lines = (record: Record<string, string>, sep: string) =>
  Object.entries(record)
    .map(([k, v]) => `${k}${sep}${v}`)
    .join("\n");
const parseLines = (text: string, sep: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const i = l.indexOf(sep);
        return i < 0 ? [l, ""] : [l.slice(0, i).trim(), l.slice(i + sep.length).trim()];
      }),
  );

function Advanced({ input, set }: { input: AppInput; set: (patch: Partial<AppInput>) => void }) {
  const [envText, setEnvText] = useState(() => lines(input.env, "="));
  const [headerText, setHeaderText] = useState(() => lines(input.headers, ": "));
  return (
    <div className="flex flex-col gap-4 rounded-2xl bg-card p-4 shadow-[inset_0_0_0_1px_var(--line-strong)]">
      <Field label="Runs as">
        <Select
          value={input.transport}
          onChange={(transport) => set({ transport })}
          options={[
            { value: "stdio", label: "A command on the gateway (stdio)" },
            { value: "http", label: "A server at a URL (HTTP)" },
          ]}
        />
      </Field>
      {input.transport === "stdio" ? (
        <>
          <Field label="Command">
            <input
              className={cx(inputClass, "font-mono text-[14px]")}
              value={input.command}
              placeholder="npx"
              onChange={(e) => set({ command: e.target.value })}
            />
          </Field>
          <Field label="Arguments" hint="One per line.">
            <textarea
              className={cx(textareaClass, "min-h-[72px] font-mono text-[14px]")}
              value={input.args.join("\n")}
              onChange={(e) => set({ args: e.target.value.split("\n") })}
            />
          </Field>
          <Field label="Environment" hint="NAME=value, one per line. Stored on the gateway.">
            <textarea
              className={cx(textareaClass, "min-h-[72px] font-mono text-[14px]")}
              value={envText}
              onChange={(e) => {
                setEnvText(e.target.value);
                set({ env: parseLines(e.target.value, "=") });
              }}
            />
          </Field>
        </>
      ) : (
        <>
          <Field label="URL">
            <input
              className={cx(inputClass, "font-mono text-[14px]")}
              value={input.url}
              placeholder="https://example.com/mcp"
              onChange={(e) => set({ url: e.target.value })}
            />
          </Field>
          <Field label="Headers" hint="Name: value, one per line.">
            <textarea
              className={cx(textareaClass, "min-h-[72px] font-mono text-[14px]")}
              value={headerText}
              onChange={(e) => {
                setHeaderText(e.target.value);
                set({ headers: parseLines(e.target.value, ":") });
              }}
            />
          </Field>
        </>
      )}
    </div>
  );
}
