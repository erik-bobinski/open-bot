import { LATER_EVENTS } from "@open-bot/contracts";
import { ArrowDown, Paperclip } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { ICON, Spinner } from "../../components/ui.tsx";
import { useGatewayStream } from "@open-bot/client/rpc/hooks";
import { markSeen, userIsLooking } from "@open-bot/client/state/attention";
import { goTo, useGoTo } from "@open-bot/client/state/search";
import type { ThreadView } from "@open-bot/client/state/threadReducer";
import {
  applyThreadItem,
  getThreadView,
  HISTORY_TAIL,
  loadOlder,
  markUnsynchronized,
} from "@open-bot/client/state/threads";
import { flash } from "./Citations.tsx";
import type { ComposerHandle } from "./Composer.tsx";

/**
 * Keeps a chat (a bot's or a group's) streaming while it's open; null: not yet. Returns the
 * stream's error.
 */
export const useChatStream = (chatId: string | null): string | null =>
  useGatewayStream({
    open: (client) => {
      if (chatId === null) return null;
      markUnsynchronized(chatId);
      // A fresh open replays only the recent part; scrolling up loads the rest (loadOlder).
      const afterSeq = getThreadView(chatId).lastSeq;
      return client["threads.subscribe"]({
        threadId: chatId,
        afterSeq,
        ...(afterSeq === 0 ? { tail: HISTORY_TAIL } : {}),
        knows: LATER_EVENTS,
      });
    },
    onItem: (item) => chatId !== null && applyThreadItem(chatId, item),
    deps: [chatId],
    retryMs: 3000,
  });

/** Reading the open conversation clears its unread dot (only while the window has focus). */
export function useMarkSeen(chatId: string, lastSeq: number) {
  useEffect(() => {
    const mark = () => {
      if (userIsLooking()) markSeen(chatId, lastSeq);
    };
    mark();
    window.addEventListener("focus", mark);
    document.addEventListener("visibilitychange", mark);
    return () => {
      window.removeEventListener("focus", mark);
      document.removeEventListener("visibilitychange", mark);
    };
  }, [chatId, lastSeq]);
}

/**
 * The scrolling part of a chat with its composer below: sticks to the bottom, loads older history
 * near the top, offers a way back down, and takes dropped files.
 */
export function ChatScroller({
  chatId,
  view,
  replies,
  streamError,
  empty,
  children,
  status,
  composer,
  composerRef,
}: {
  chatId: string;
  view: ThreadView | undefined;
  /** How many replies are shown, for "3 new messages" while scrolled up. */
  replies: number;
  streamError: string | null;
  /** Shown while there's nothing in the chat; null otherwise. */
  empty: ReactNode;
  children: ReactNode;
  status: ReactNode;
  composer: ReactNode;
  composerRef: RefObject<ComposerHandle | null>;
}) {
  const loading = !view?.synchronized && (view?.order.length ?? 0) === 0;
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const isFileDrag = (e: DragEvent) => e.dataTransfer.types.includes("Files");

  // ── stick-to-bottom scrolling ──
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [showJump, setShowJump] = useState(false);
  // Replies that arrived while scrolled up ("N new messages").
  const [seenReplies, setSeenReplies] = useState(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  });

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);

  // Older history: fetched near the top; once it's in, keep what was on screen where it was.
  const heightBeforeOlder = useRef<number | null>(null);
  const firstSeq = view?.firstSeq;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || heightBeforeOlder.current === null) return;
    el.scrollTop += el.scrollHeight - heightBeforeOlder.current;
    heightBeforeOlder.current = null;
  }, [firstSeq]);
  const maybeLoadOlder = (el: HTMLDivElement) => {
    const current = getThreadView(chatId);
    if (el.scrollTop > 400 || current.firstSeq <= 1 || current.loadingOlder) return;
    heightBeforeOlder.current = el.scrollHeight;
    void loadOlder(chatId);
  };

  // Opened from the search: at the message that was found.
  const hit = useGoTo((s) => (s.hit?.threadId === chatId ? s.hit : null));
  useLayoutEffect(() => {
    if (!hit || !view) return;
    goTo(hit, view, () => {
      const message = scroller.current?.querySelector(`[data-item="${CSS.escape(hit.itemId)}"]`);
      if (!message) return false;
      atBottom.current = false;
      flash(message);
      return true;
    });
  }, [hit, view]);

  const jump = () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = true;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  };

  if (!showJump && seenReplies !== replies) setSeenReplies(replies);
  const fresh = showJump ? Math.max(0, replies - seenReplies) : 0;

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDrop={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        composerRef.current?.attach(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget;
            const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            atBottom.current = bottom;
            if (showJump === bottom) setShowJump(!bottom);
            maybeLoadOlder(el);
          }}
          className="h-full scroll-pt-[72px] overflow-x-hidden overflow-y-auto"
        >
          <div className="mx-auto flex min-h-full w-full max-w-[760px] flex-col px-4 pt-[72px] pb-6">
            {loading ? (
              <div className="flex flex-1 items-center justify-center text-ink-40">
                <Spinner />
              </div>
            ) : null}
            {empty}
            {view?.loadingOlder ? (
              <div className="flex justify-center py-3 text-ink-40">
                <Spinner />
              </div>
            ) : null}
            {loading || empty ? null : <div className="flex-1" />}
            {children}
            {status}
            {streamError ? (
              <div className="mt-3 text-center text-[13px] text-red">
                Live updates interrupted: {streamError}
              </div>
            ) : null}
          </div>
        </div>
        {showJump ? (
          fresh > 0 ? (
            <button
              type="button"
              onClick={jump}
              className="absolute bottom-3 left-1/2 inline-flex h-7 -translate-x-1/2 animate-fade-in items-center gap-1 rounded-full bg-blue pr-3 pl-2 text-[14px] font-medium whitespace-nowrap text-white shadow-pop transition-[filter] hover:brightness-110"
            >
              <ArrowDown className="size-3.5 [stroke-width:2]" />
              {fresh === 1 ? "1 new message" : `${fresh} new messages`}
            </button>
          ) : (
            <button
              type="button"
              onClick={jump}
              aria-label="Jump to latest"
              className="absolute bottom-3 left-1/2 inline-flex size-9 -translate-x-1/2 animate-fade-in items-center justify-center rounded-full bg-elevated text-ink-60 shadow-pop transition-colors hover:text-ink"
            >
              <ArrowDown className={ICON} />
            </button>
          )
        ) : null}
      </div>
      {composer}
      {dragging ? (
        <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-ink-30 bg-panel/95">
          <div
            className="flex items-center gap-2 rounded-xl bg-card px-5 py-3 text-sm font-medium"
            role="status"
          >
            <Paperclip className="size-4" /> Drop to attach
          </div>
        </div>
      ) : null}
    </div>
  );
}
