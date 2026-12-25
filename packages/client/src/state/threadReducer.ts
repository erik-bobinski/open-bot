import type {
  ApprovalDecision,
  AttachmentRef,
  Citation,
  SecretField,
  SecretStatus,
  ThreadEventEnvelope,
  ThreadStreamItem,
  ToolKind,
  ToolStatus,
} from "@open-bot/contracts";

/** In a group chat: the bot an item is from. Absent in a bot's own chat, and on the user's. */
interface From {
  readonly from?: string;
}

/** Render model for one thread, reduced from `threads.subscribe`. */
export type ChatItem =
  | {
      readonly type: "user";
      readonly id: string;
      readonly text: string;
      readonly attachments?: readonly AttachmentRef[];
      readonly citations?: readonly Citation[];
      /** Sent mid-turn and steered into that turn rather than queued. */
      readonly steered?: boolean;
      /** Sent by a cron, not typed. */
      readonly cron?: { readonly id: string; readonly name: string };
      /** Sent by another bot asking this one (ask_bot), not typed. */
      readonly fromBot?: { readonly id: string; readonly name: string };
      readonly seq?: number;
      readonly at: number;
    }
  | (From & {
      readonly type: "assistant";
      readonly id: string;
      readonly text: string;
      /** True while only deltas have arrived. */
      readonly streaming: boolean;
      readonly at: number;
    })
  | (From & {
      readonly type: "reasoning";
      readonly id: string;
      readonly text: string;
      readonly at: number;
    })
  | (From & {
      readonly type: "tool";
      readonly id: string;
      readonly kind: ToolKind;
      readonly title: string;
      readonly input: string;
      readonly status: ToolStatus;
      readonly denied?: boolean;
      readonly output: string | null;
      readonly at: number;
    })
  | (From & {
      readonly type: "approval";
      readonly id: string;
      readonly requestId: string;
      readonly kind: ToolKind;
      readonly title: string;
      readonly detail: string;
      /** What "Always allow" would add to the permission rules. */
      readonly rules?: ReadonlyArray<string>;
      readonly decision: ApprovalDecision | null;
      /** The permission rule that answered it, when no one was asked. */
      readonly rule?: string;
      readonly at: number;
    })
  | (From & {
      readonly type: "secret";
      readonly id: string;
      readonly requestId: string;
      readonly label: string;
      readonly reason: string;
      readonly fields: readonly SecretField[];
      /** null while it waits for an answer. */
      readonly status: SecretStatus | null;
      readonly at: number;
    })
  | {
      readonly type: "turnError";
      readonly id: string;
      readonly status: "interrupted" | "failed";
      readonly error: string | null;
      readonly at: number;
    }
  | {
      readonly type: "notice";
      readonly id: string;
      readonly level: "info" | "error";
      readonly text: string;
      readonly at: number;
    }
  /** A turn nobody wrote anything for (the bot acts on a reaction): what follows is its own. */
  | { readonly type: "turn"; readonly id: string; readonly at: number }
  /** A group chat's own news: someone joined or left, or it got a new name. */
  | {
      readonly type: "member";
      readonly id: string;
      readonly change: "added" | "removed";
      readonly bot: { readonly id: string; readonly name: string };
      readonly at: number;
    }
  | { readonly type: "renamed"; readonly id: string; readonly name: string; readonly at: number };

export interface ThreadView {
  readonly threadId: string;
  readonly order: ReadonlyArray<string>;
  readonly items: Readonly<Record<string, ChatItem>>;
  /** Max seq of persisted (non-ephemeral) events — the resubscribe cursor. */
  readonly lastSeq: number;
  /** Turn currently running, if any. */
  readonly activeTurnId: string | null;
  /** Something was sent since the last turn started, so the next one is about that. */
  readonly asked: boolean;
  /** User messages after the current turn start, through its end, are queued. */
  readonly queuedRange: { readonly after: number; readonly before?: number } | null;
  /** Replay finished; everything after this is live. */
  readonly synchronized: boolean;
  /** Approvals resolved before their request arrived (defensive against reordering). */
  readonly resolved: Readonly<Record<string, ApprovalDecision>>;
  /** First seq loaded: above 1 means older history can still be fetched (`threads.history`). */
  readonly firstSeq: number;
  /** An older page is being fetched. */
  readonly loadingOlder: boolean;
  /**
   * Reactions by message id, then by who: "user", "bot", or in a group the bot's id. Kept apart from
   * the messages, which may be on an older page than the reaction.
   */
  readonly reactions: Readonly<Record<string, Reactions>>;
}
export type Reactions = Readonly<Record<string, string>>;

export const emptyThreadView = (threadId: string): ThreadView => ({
  threadId,
  order: [],
  items: {},
  lastSeq: 0,
  activeTurnId: null,
  asked: false,
  queuedRange: null,
  synchronized: false,
  resolved: {},
  firstSeq: 1,
  loadingOlder: false,
  reactions: {},
});

const upsert = (view: ThreadView, item: ChatItem): ThreadView => {
  const exists = item.id in view.items;
  return {
    ...view,
    items: { ...view.items, [item.id]: item },
    order: exists ? view.order : [...view.order, item.id],
  };
};

function applyEnvelope(view: ThreadView, envelope: ThreadEventEnvelope): ThreadView {
  const { event, at } = envelope;
  if (!envelope.ephemeral && envelope.seq <= view.lastSeq && view.lastSeq > 0) {
    // Already applied (replay overlap after a reconnect).
    return view;
  }
  const next: ThreadView = envelope.ephemeral
    ? view
    : { ...view, lastSeq: Math.max(view.lastSeq, envelope.seq) };
  const from: From = envelope.botId ? { from: envelope.botId } : {};

  switch (event._tag) {
    case "UserMessage":
      return upsert(event.steered ? next : { ...next, asked: true }, {
        type: "user",
        id: event.itemId,
        text: event.text,
        seq: envelope.seq,
        at,
        ...(event.attachments ? { attachments: event.attachments } : {}),
        ...(event.citations ? { citations: event.citations } : {}),
        ...(event.steered ? { steered: true } : {}),
        ...(event.cron ? { cron: event.cron } : {}),
        ...(event.fromBot ? { fromBot: event.fromBot } : {}),
      });
    case "AssistantDelta": {
      const prev = next.items[event.itemId];
      const text = prev && prev.type === "assistant" ? prev.text + event.text : event.text;
      if (prev && prev.type === "assistant" && !prev.streaming) return next; // final already here
      return upsert(next, {
        type: "assistant",
        ...from,
        id: event.itemId,
        text,
        streaming: true,
        at: prev?.at ?? at,
      });
    }
    case "AssistantMessage": {
      const prev = next.items[event.itemId];
      return upsert(next, {
        type: "assistant",
        ...from,
        id: event.itemId,
        text: event.text,
        streaming: false,
        at: prev?.at ?? at,
      });
    }
    case "Reasoning":
      return upsert(next, { type: "reasoning", ...from, id: event.itemId, text: event.text, at });
    case "ToolCall": {
      const prev = next.items[event.itemId];
      const denied =
        event.status === "failed" &&
        (/^the user denied this action\.?$/i.test(event.output?.trim() ?? "") ||
          next.order.some((id) => {
            const approval = next.items[id];
            return (
              approval?.type === "approval" &&
              approval.decision === "deny" &&
              approval.kind === event.kind &&
              approval.at >= (prev?.at ?? 0) &&
              approval.detail
                .split("\n")
                .some((line) => line.replace(/^\$ /, "").trim() === event.input.trim()) &&
              event.input.trim().length > 0
            );
          }));
      return upsert(next, {
        type: "tool",
        ...from,
        id: event.itemId,
        kind: event.kind,
        title: event.title,
        input: event.input,
        status: event.status,
        ...(denied ? { denied } : {}),
        output: event.output,
        at: prev?.at ?? at,
      });
    }
    case "ApprovalRequested": {
      const id = `approval:${event.requestId}`;
      const prev = next.items[id];
      return upsert(next, {
        type: "approval",
        ...from,
        id,
        requestId: event.requestId,
        kind: event.kind,
        title: event.title,
        detail: event.detail,
        ...(event.rules ? { rules: event.rules } : {}),
        decision:
          (prev?.type === "approval" ? prev.decision : null) ??
          next.resolved[event.requestId] ??
          null,
        at,
      });
    }
    case "ApprovalResolved": {
      const id = `approval:${event.requestId}`;
      const prev = next.items[id];
      const withResolved = {
        ...next,
        resolved: { ...next.resolved, [event.requestId]: event.decision },
      };
      if (prev?.type !== "approval") return withResolved;
      return upsert(withResolved, {
        ...prev,
        decision: event.decision,
        ...(event.rule ? { rule: event.rule } : {}),
      });
    }
    case "SecretRequested":
      return upsert(next, {
        type: "secret",
        ...from,
        id: `secret:${event.requestId}`,
        requestId: event.requestId,
        label: event.label,
        reason: event.reason,
        fields: event.fields,
        status: null,
        at,
      });
    case "SecretResolved": {
      const prev = next.items[`secret:${event.requestId}`];
      return prev?.type === "secret" ? upsert(next, { ...prev, status: event.status }) : next;
    }
    case "TurnStarted":
      return {
        ...(next.asked
          ? next
          : upsert(next, { type: "turn", id: `turn-start:${event.turnId}`, at })),
        asked: false,
        activeTurnId: event.turnId,
        queuedRange: { after: envelope.seq },
      };
    case "TurnFinished": {
      const ended = next.activeTurnId === event.turnId;
      const cleared: ThreadView = {
        ...next,
        activeTurnId: ended ? null : next.activeTurnId,
        queuedRange:
          ended && next.queuedRange
            ? event.status === "interrupted"
              ? null
              : { ...next.queuedRange, before: envelope.seq }
            : next.queuedRange,
      };
      // Any assistant text still marked streaming is as final as it will get.
      const items = { ...cleared.items };
      for (const id of cleared.order) {
        const item = items[id];
        if (item?.type === "assistant" && item.streaming) items[id] = { ...item, streaming: false };
      }
      const settled = { ...cleared, items };
      if (event.status === "completed") return settled;
      return upsert(withoutNotice(settled, event.error), {
        type: "turnError",
        id: `turn:${event.turnId}`,
        status: event.status,
        error: event.error,
        at,
      });
    }
    case "Notice": {
      // Interrupt records a notice when it discards the pending queue.
      const dropped =
        event.level === "info" && /^Stopped\. \d+ queued messages?\b/.test(event.text);
      const noticed =
        dropped && next.queuedRange ? { ...next, queuedRange: { after: envelope.seq } } : next;
      return upsert(noticed, {
        type: "notice",
        id: `notice:${envelope.seq}:${at}:${next.order.length}`,
        level: event.level,
        text: event.text,
        at,
      });
    }
    case "Reacted": {
      const who = event.bot ? (envelope.botId ?? "bot") : "user";
      const { [who]: _before, ...others } = next.reactions[event.itemId] ?? {};
      const now: Reactions = event.emoji ? { ...others, [who]: event.emoji } : others;
      return { ...next, reactions: { ...next.reactions, [event.itemId]: now } };
    }
    case "MemberAdded":
    case "MemberRemoved":
      return upsert(next, {
        type: "member",
        id: `member:${envelope.seq}`,
        change: event._tag === "MemberAdded" ? "added" : "removed",
        bot: event.bot,
        at,
      });
    case "GroupRenamed":
      return upsert(next, {
        type: "renamed",
        id: `renamed:${envelope.seq}`,
        name: event.name,
        at,
      });
  }
}

/**
 * Without the notice that says what a turn failed with: Codex tells it twice, once as an error and once
 * with the turn's end.
 */
function withoutNotice(view: ThreadView, error: string | null): ThreadView {
  if (error === null) return view;
  for (let i = view.order.length - 1; i >= 0; i--) {
    const id = view.order[i]!;
    const item = view.items[id];
    if (item?.type === "turn" || item?.type === "user") break;
    if (item?.type !== "notice" || item.text !== error) continue;
    const { [id]: _said, ...items } = view.items;
    return { ...view, items, order: view.order.filter((other) => other !== id) };
  }
  return view;
}

/** Pure reducer: fold one `ThreadStreamItem` into the view. */
export function reduceThread(view: ThreadView, item: ThreadStreamItem): ThreadView {
  switch (item._tag) {
    case "Synchronized":
      return {
        ...view,
        synchronized: true,
        lastSeq: Math.max(view.lastSeq, item.lastSeq),
        // Only a windowed open says where it started; a resume keeps what's loaded.
        ...(item.firstSeq !== undefined ? { firstSeq: item.firstSeq } : {}),
      };
    case "Event":
      if (item.envelope.threadId !== view.threadId) return view;
      return applyEnvelope(view, item.envelope);
  }
}

export const reduceThreadAll = (
  view: ThreadView,
  items: ReadonlyArray<ThreadStreamItem>,
): ThreadView => items.reduce(reduceThread, view);

/** Approvals still waiting for a decision. */
export const pendingApprovals = (view: ThreadView) =>
  view.order
    .map((id) => view.items[id])
    .filter(
      (i): i is Extract<ChatItem, { type: "approval" }> =>
        i?.type === "approval" && i.decision === null,
    );

export const isQueued = (item: ChatItem, view: ThreadView): boolean => {
  const range = view.queuedRange;
  return (
    item.type === "user" &&
    !item.steered &&
    item.seq !== undefined &&
    range !== null &&
    item.seq > range.after &&
    (range.before === undefined || item.seq < range.before)
  );
};
