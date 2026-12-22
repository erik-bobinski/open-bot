import { MAX_CITATION_CHARS, MAX_CITATIONS, type Citation } from "@open-bot/contracts";
import { create } from "zustand";

/** A citation waiting in the composer (T3 Code's "Cite"), with a local id for editing. */
export interface PendingCitation extends Citation {
  readonly id: string;
}

/** Citations being written, per thread (like drafts). */
export const useCitations = create<Readonly<Record<string, ReadonlyArray<PendingCitation>>>>(
  () => ({}),
);

let nextId = 0;

/** Why a selection can't be cited, or null when it can. */
export const citeProblem = (threadId: string, text: string): string | null => {
  if (!text.trim()) return "Nothing selected";
  if (text.length > MAX_CITATION_CHARS) return "Selection is too long to cite";
  if ((useCitations.getState()[threadId]?.length ?? 0) >= MAX_CITATIONS)
    return `Cite up to ${MAX_CITATIONS} bits per message`;
  return null;
};

/** Adds a citation and returns its id (null when it can't be cited). */
export function addCitation(threadId: string, itemId: string, text: string): string | null {
  const trimmed = text.trim();
  if (citeProblem(threadId, trimmed)) return null;
  const id = `cite-${++nextId}`;
  useCitations.setState((s) => ({
    [threadId]: [...(s[threadId] ?? []), { id, itemId, text: trimmed, comment: "" }],
  }));
  return id;
}

/** Longest start of a message quoted when replying to all of it. */
const MAX_REPLY_CHARS = 600;

/** Reply to a whole message: one at a time, so another replaces it. */
export function replyTo(threadId: string, itemId: string, text: string) {
  const start = text.trim();
  const quote = start.length > MAX_REPLY_CHARS ? `${start.slice(0, MAX_REPLY_CHARS)}…` : start;
  if (!quote) return;
  const reply = { id: `cite-${++nextId}`, itemId, text: quote, comment: "", whole: true };
  useCitations.setState((s) => ({
    [threadId]: [reply, ...(s[threadId] ?? []).filter((c) => !c.whole)],
  }));
}

export function setCitationComment(threadId: string, id: string, comment: string) {
  useCitations.setState((s) => ({
    [threadId]: (s[threadId] ?? []).map((c) => (c.id === id ? { ...c, comment } : c)),
  }));
}

export function removeCitation(threadId: string, id: string) {
  useCitations.setState((s) => ({ [threadId]: (s[threadId] ?? []).filter((c) => c.id !== id) }));
}

export function clearCitations(threadId: string) {
  useCitations.setState((s) => {
    const { [threadId]: _gone, ...rest } = s;
    return rest;
  }, true);
}

/** What goes over the wire (no local ids). */
export const citationsToSend = (pending: ReadonlyArray<PendingCitation>): Citation[] =>
  pending.map(({ itemId, text, comment, whole }) => ({
    itemId,
    text,
    comment,
    ...(whole ? { whole } : {}),
  }));
