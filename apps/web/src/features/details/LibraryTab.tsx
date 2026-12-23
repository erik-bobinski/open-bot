import type { LibraryItem } from "@open-bot/contracts";
import { FileText, Music, Search, Video } from "lucide-react";
import { useMemo, useState } from "react";

import { cx, Dialog, PANE_CARD, Spinner } from "../../components/ui.tsx";
import { saveFile } from "../../lib/saveFile.ts";
import { fileSize } from "@open-bot/client/lib/attachments";
import { normalizeUrl } from "@open-bot/client/rpc/settings";
import { useConnection } from "@open-bot/client/state/connection";
import { toast } from "@open-bot/client/state/toast";
import {
  isMedia,
  libraryGroups,
  useBotLibrary,
  type LibraryFilter,
} from "@open-bot/client/state/knowledge";

/** Library: every file in the bot's chats (or the group's), searchable, by Today / This week / …. */
export function LibraryTab({
  id,
  name,
  visible,
}: {
  /** The bot, or the group chat. */
  id: string;
  /** Who the files were sent to. */
  name: string;
  visible: boolean;
}) {
  const { items, error } = useBotLibrary(id, visible);
  const settings = useConnection((s) => s.settings);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [preview, setPreview] = useState<LibraryItem | null>(null);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = (items ?? []).filter(
      (item) =>
        (!q || item.name.toLowerCase().includes(q)) &&
        (filter === "all" || (filter === "media") === isMedia(item)),
    );
    return libraryGroups(shown);
  }, [items, query, filter]);

  const url = (item: LibraryItem) =>
    settings
      ? `${normalizeUrl(settings.url)}/attachments/${encodeURIComponent(item.threadId)}/${encodeURIComponent(item.id)}?token=${encodeURIComponent(settings.token)}`
      : "";

  return (
    <section aria-label="Library" className="flex flex-col gap-6">
      <div className="focus-ring-within relative flex h-9 items-center rounded-full border border-line bg-card">
        <Search className="pointer-events-none absolute left-3 size-4 text-ink-60 [stroke-width:1.5]" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search"
          aria-label="Search the library"
          className="h-full w-full min-w-0 bg-transparent pr-3 pl-9 text-[15px] outline-none placeholder:text-ink-60 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
      </div>
      <div className="flex gap-1.5 px-2" role="radiogroup" aria-label="Show">
        {(
          [
            ["all", "All"],
            ["media", "Media"],
            ["files", "Files"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={filter === id}
            onClick={() => setFilter(id)}
            className={cx(
              "h-7 rounded-full px-2.5 text-[14px] leading-[20px] transition-colors",
              filter === id
                ? "bg-primary font-medium text-primary-fg"
                : "bg-field text-ink hover:bg-pressed",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {error ? <p className="px-3 text-[14px] text-red">{error}</p> : null}
      {items === null && !error ? (
        <div className="flex justify-center py-6 text-ink-40">
          <Spinner />
        </div>
      ) : null}
      {items !== null && groups.length === 0 ? (
        <p className={cx(PANE_CARD, "px-3 py-2.5 text-[14px] leading-[20px] text-ink-60")}>
          {items.length === 0 ? `Files you send ${name} show up here.` : "Nothing matches."}
        </p>
      ) : null}
      {groups.map((group) => (
        <div key={group.label}>
          <h3 className="mb-2.5 px-3 text-[14px] leading-[20px] text-ink-60">{group.label}</h3>
          <ul className={cx(PANE_CARD, "flex flex-col p-1")}>
            {group.items.map((item) => (
              <li key={item.id}>
                <LibraryRow
                  item={item}
                  url={url(item)}
                  onOpen={
                    item.kind === "image"
                      ? () => setPreview(item)
                      : () =>
                          void saveFile(url(item), item.name).catch(() =>
                            toast(`Couldn't download ${item.name}.`),
                          )
                  }
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
      {preview ? (
        <Dialog title={preview.name} onClose={() => setPreview(null)} className="sm:max-w-[900px]">
          <img
            src={url(preview)}
            alt={preview.name}
            referrerPolicy="no-referrer"
            className="mx-auto max-h-[76dvh] max-w-full rounded-lg object-contain"
          />
        </Dialog>
      ) : null}
    </section>
  );
}

function LibraryRow({ item, url, onOpen }: { item: LibraryItem; url: string; onOpen: () => void }) {
  const Icon = item.mimeType.startsWith("audio/")
    ? Music
    : item.mimeType.startsWith("video/")
      ? Video
      : FileText;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-9 w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover"
      title={item.name}
    >
      {item.kind === "image" ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="size-6 shrink-0 rounded-md bg-field object-cover"
        />
      ) : (
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-field">
          <Icon className="size-3.5 text-ink-60 [stroke-width:1.5]" />
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-[14px] leading-[20px]">{item.name}</span>
      <span className="shrink-0 text-[13px] text-ink-40">{fileSize(item.size)}</span>
    </button>
  );
}
