import { create } from "zustand";

export const useDrafts = create<Readonly<Record<string, string>>>(() => ({}));

export function setDraft(threadId: string, value: string) {
  useDrafts.setState((drafts) => {
    const next = { ...drafts };
    if (value) next[threadId] = value;
    else delete next[threadId];
    return next;
  }, true);
}
