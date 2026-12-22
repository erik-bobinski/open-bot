import { Bookmark, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cx, shortTime } from "../../components/ui.tsx";
import { stashSnippet, type StashEntry } from "@open-bot/client/state/stash";

/** "Stash 3" tab on the composer's shoulder. Re-keyed per stash so the count pulses. */
export function StashBadge({
  count,
  open,
  pulseKey,
  onToggle,
}: {
  count: number;
  open: boolean;
  pulseKey: number;
  onToggle: () => void;
}) {
  if (count === 0) return null;
  return (
    <button
      type="button"
      data-stash-badge
      aria-expanded={open}
      aria-label={`Stashed prompts: ${count}. ${open ? "Close" : "Open"} stash.`}
      onPointerDown={(e) => e.preventDefault()}
      onClick={onToggle}
      className={cx(
        "flex h-7 items-center gap-1.5 rounded-t-xl bg-card px-3 text-[13.5px] transition-colors duration-100",
        open ? "text-ink" : "text-ink-60 hover:text-ink",
      )}
    >
      <Bookmark className="size-3.5 [stroke-width:1.5]" />
      Stash
      <span key={pulseKey} className={cx("tabular-nums", pulseKey > 0 && "animate-stash-pulse")}>
        {count}
      </span>
    </button>
  );
}

/**
 * The stash drawer above the composer: ↑/↓ to move, Enter to restore, Delete/⌫ or × to remove,
 * Esc or a click outside to close. Restoring appends to whatever is already in the composer.
 */
export function StashDrawer({
  entries,
  onRestore,
  onDelete,
  onClose,
}: {
  entries: ReadonlyArray<StashEntry>;
  onRestore: (entry: StashEntry) => void;
  onDelete: (entry: StashEntry) => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const current = Math.min(index, entries.length - 1);

  useEffect(() => {
    const onPointer = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (root.current?.contains(el) || el?.closest?.("[data-stash-badge]")) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setIndex((i) => {
          const n = entries.length;
          const from = Math.min(i, n - 1);
          return (from + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
        });
      } else if (e.key === "Enter" && !e.shiftKey) {
        const entry = entries[Math.min(index, entries.length - 1)];
        if (!entry) return;
        e.preventDefault();
        e.stopPropagation();
        onRestore(entry);
      }
    };
    // Capture: the open drawer gets ↑/↓/Enter/Esc before the composer does.
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [entries, index, onClose, onRestore]);

  useEffect(() => {
    root.current
      ?.querySelectorAll<HTMLElement>("[data-stash-row]")
      [current]?.scrollIntoView({ block: "nearest" });
  }, [current]);

  return (
    <div
      ref={root}
      role="listbox"
      aria-label="Stashed prompts"
      className="mb-2 max-h-[260px] animate-pop-in overflow-y-auto rounded-2xl bg-card p-1.5 shadow-pop"
    >
      {entries.map((entry, i) => (
        <div
          key={entry.id}
          data-stash-row
          role="option"
          aria-selected={i === current}
          onMouseEnter={() => setIndex(i)}
          className={cx(
            "group flex items-center gap-2 rounded-xl px-2.5 py-2 transition-colors duration-100",
            i === current ? "bg-selected" : "",
          )}
        >
          <button
            type="button"
            onClick={() => onRestore(entry)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <span className="min-w-0 flex-1 truncate text-[14.5px]">{stashSnippet(entry)}</span>
            {entry.files.length + entry.droppedNames.length > 0 && entry.text.trim() ? (
              <span className="flex shrink-0 items-center gap-0.5 text-[13px] text-ink-60">
                <Paperclip className="size-3" />
                {entry.files.length + entry.droppedNames.length}
              </span>
            ) : null}
            <span className="shrink-0 text-[13px] text-ink-60">{shortTime(entry.createdAt)}</span>
          </button>
          <button
            type="button"
            aria-label="Delete stashed prompt"
            onClick={() => onDelete(entry)}
            className="grid size-6 shrink-0 place-items-center rounded-full text-ink-60 opacity-0 transition-opacity hover:bg-hover hover:text-ink group-hover:opacity-100 focus-visible:opacity-100"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ))}
      <div className="px-2.5 pt-1.5 pb-1 text-[12.5px] text-ink-60">
        ↑↓ to choose · Enter restores · Esc closes
      </div>
    </div>
  );
}
