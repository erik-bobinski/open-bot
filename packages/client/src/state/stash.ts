import { create } from "zustand";

import { newId } from "../newId.ts";

/**
 * Per-bot prompt stash (T3 Code's ⌘S stash, scoped to each bot): set the composer aside —
 * text and attachments — and bring it back later. Lives in localStorage on this device.
 */
export interface StashedFile {
  readonly name: string;
  readonly mimeType: string;
  readonly dataUrl: string;
}

export interface StashEntry {
  readonly id: string;
  readonly createdAt: number;
  readonly text: string;
  readonly files: ReadonlyArray<StashedFile>;
  /** Attachments that didn't fit in the storage budget and weren't kept. */
  readonly droppedNames: ReadonlyArray<string>;
}

export const MAX_STASH_ENTRIES = 20;
/** localStorage is ~5 MB per origin and shared with everything else; keep each entry modest. */
export const MAX_ENTRY_ATTACHMENT_CHARS = 2_000_000;
const KEY = "open-bot.stash.v1";

type StashState = Readonly<Record<string, ReadonlyArray<StashEntry>>>;

const isEntry = (v: unknown): v is StashEntry => {
  const e = v as Partial<StashEntry> | null;
  return (
    !!e &&
    typeof e.id === "string" &&
    typeof e.createdAt === "number" &&
    typeof e.text === "string" &&
    Array.isArray(e.files) &&
    Array.isArray(e.droppedNames)
  );
};

const read = (): StashState => {
  try {
    const raw = globalThis.localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, ReadonlyArray<StashEntry>> = {};
    for (const [botId, entries] of Object.entries(parsed)) {
      if (Array.isArray(entries)) out[botId] = entries.filter(isEntry).slice(0, MAX_STASH_ENTRIES);
    }
    return out;
  } catch {
    return {};
  }
};

/** False when the browser refused the write (quota / private mode). */
const write = (state: StashState): boolean => {
  try {
    globalThis.localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
};

export const useStash = create<StashState>(() => read());

const EMPTY: ReadonlyArray<StashEntry> = [];
export const useBotStash = (botId: string): ReadonlyArray<StashEntry> =>
  useStash((s) => s[botId] ?? EMPTY);

/** Keeps attachments in order until the budget runs out; the rest are named as dropped. */
export function fitAttachments(files: ReadonlyArray<StashedFile>): {
  kept: StashedFile[];
  droppedNames: string[];
} {
  const kept: StashedFile[] = [];
  const droppedNames: string[] = [];
  let used = 0;
  for (const f of files) {
    if (used + f.dataUrl.length > MAX_ENTRY_ATTACHMENT_CHARS) droppedNames.push(f.name);
    else {
      used += f.dataUrl.length;
      kept.push(f);
    }
  }
  return { kept, droppedNames };
}

/**
 * Pushes an entry to the front of a bot's stash (evicting the oldest past the cap).
 * Returns false — and changes nothing — if it couldn't be saved, so the caller keeps the composer.
 */
export function stashFor(
  botId: string,
  fields: Pick<StashEntry, "text" | "files" | "droppedNames">,
): boolean {
  const entry: StashEntry = { id: newId(), createdAt: Date.now(), ...fields };
  const current = useStash.getState();
  const nextEntries = [entry, ...(current[botId] ?? [])].slice(0, MAX_STASH_ENTRIES);
  const next = { ...current, [botId]: nextEntries };
  if (!write(next)) return false;
  useStash.setState(next, true);
  return true;
}

/** Removes and returns an entry (restore = take). */
export function takeFrom(botId: string, entryId: string): StashEntry | null {
  const current = useStash.getState();
  const entries = current[botId] ?? [];
  const entry = entries.find((e) => e.id === entryId) ?? null;
  if (!entry) return null;
  const rest = entries.filter((e) => e.id !== entryId);
  const next = { ...current };
  if (rest.length) next[botId] = rest;
  else delete next[botId];
  write(next);
  useStash.setState(next, true);
  return entry;
}

export function forgetBotStash(botId: string) {
  const current = useStash.getState();
  if (!current[botId]) return;
  const { [botId]: _gone, ...next } = current;
  write(next);
  useStash.setState(next, true);
}

const SNIPPET = 90;
export function stashSnippet(entry: StashEntry): string {
  const text = entry.text.trim().replace(/\s+/g, " ");
  if (text) return text.length > SNIPPET ? `${text.slice(0, SNIPPET - 1)}…` : text;
  const n = entry.files.length + entry.droppedNames.length;
  return n === 0 ? "(empty)" : n === 1 ? "(1 attachment)" : `(${n} attachments)`;
}

export const readAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read file"));
    reader.readAsDataURL(file);
  });

/**
 * A stashed file back as a File. Decoded here rather than with fetch(dataUrl): the desktop app's
 * Content-Security-Policy doesn't allow fetching data: URLs, so restoring failed there.
 */
export async function fileFromStash(f: StashedFile): Promise<File> {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(f.dataUrl);
  if (!match) throw new Error(`Unreadable stashed attachment: ${f.name}`);
  const [, type = "", isBase64, body = ""] = match;
  const bytes = isBase64
    ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(decodeURIComponent(body));
  return new File([bytes], f.name, { type: f.mimeType || type || "application/octet-stream" });
}
