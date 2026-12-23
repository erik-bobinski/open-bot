import type { AttachmentUpload, Citation } from "@open-bot/contracts";
import { useEffect } from "react";
import { create } from "zustand";

import { newId } from "../newId.ts";
import { call } from "../rpc/gateway.ts";
import { useThreadViews } from "./threads.ts";

// A send stays locked while its chat is closed and reopened.
export const useSending = create<ReadonlySet<string>>(() => new Set());

/** A message whose sending failed. It may have arrived anyway: the connection can drop just after. */
interface Unanswered {
  readonly id: string;
  /** What was in the message box: its words, files and citations, compared one by one. */
  readonly box: ReadonlyArray<unknown>;
}
export const useUnanswered = create<Readonly<Record<string, Unanswered>>>(() => ({}));

const forget = (threadId: string) =>
  useUnanswered.setState((s) => {
    const { [threadId]: _gone, ...rest } = s;
    return rest;
  }, true);

const sameBox = (a: ReadonlyArray<unknown>, b: ReadonlyArray<unknown>) =>
  a.length === b.length && a.every((part, i) => Object.is(part, b[i]));

/**
 * Sends a message. Trying again with the same things in the box is the same message to the gateway,
 * so it doesn't arrive twice; with anything changed it's a new one.
 */
export async function sendMessage(
  threadId: string,
  box: ReadonlyArray<unknown>,
  message: {
    readonly text: string;
    readonly attachments?: ReadonlyArray<AttachmentUpload>;
    readonly citations?: ReadonlyArray<Citation>;
  },
): Promise<void> {
  const last = useUnanswered.getState()[threadId];
  const id = last && sameBox(last.box, box) ? last.id : newId();
  useUnanswered.setState({ [threadId]: { id, box } });
  await call((c) => c["threads.send"]({ threadId, id, ...message }));
  forget(threadId);
}

/**
 * Back online, a message that seemed lost can turn out to be in the chat. Calls `onArrived` then,
 * to empty the box; not if what's in the box has changed since.
 */
export function useArrived(threadId: string, box: ReadonlyArray<unknown>, onArrived: () => void) {
  const sending = useSending((s) => s.has(threadId));
  const last = useUnanswered((s) => s[threadId]);
  const arrived = useThreadViews((s) => !!last && s[threadId]?.items[last.id] !== undefined);
  useEffect(() => {
    if (!arrived || sending || !last) return;
    forget(threadId);
    if (sameBox(last.box, box)) onArrived();
  });
}
