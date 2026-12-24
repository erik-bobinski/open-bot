import type { Citation } from "@open-bot/contracts";
import {
  addCitation,
  citeProblem,
  removeCitation,
  setCitationComment,
  useCitations,
} from "@open-bot/client/state/citations";
import { toast } from "@open-bot/client/state/toast";
import { markdownPreview } from "@open-bot/client/lib/preview";
import { Quote, Reply, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * T3 Code-style citing: select text in a bot's reply and a Cite button appears; each cite waits
 * above the composer with an optional comment, goes with the next message, and shows on it as a
 * quote card that jumps back to the reply. Replies are marked with `data-cite-item={itemId}`.
 */

/** A message on one line, without its Markdown. */
const plainLine = (text: string) => markdownPreview(text) || text;

/** The reply a node belongs to, if it's inside one. */
const replyOf = (node: Node | null): HTMLElement | null =>
  (node instanceof HTMLElement ? node : node?.parentElement)?.closest<HTMLElement>(
    "[data-cite-item]",
  ) ?? null;

/** Floating "Cite" button over a selection inside one bot reply. */
export function CiteButton({
  threadId,
  onCited,
}: {
  threadId: string;
  onCited: (id: string) => void;
}) {
  const [at, setAt] = useState<{ x: number; y: number; itemId: string; text: string } | null>(null);
  useEffect(() => {
    const update = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return setAt(null);
      const from = replyOf(sel.anchorNode);
      const to = replyOf(sel.focusNode);
      if (!from || from !== to) return setAt(null);
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect.width && !rect.height) return setAt(null);
      setAt({
        x: rect.left + rect.width / 2,
        y: rect.top,
        itemId: from.dataset.citeItem ?? "",
        text: sel.toString(),
      });
    };
    // After the mouse is released (not while dragging), and for keyboard selection.
    const onUp = () => setTimeout(update, 0);
    const onKey = (e: KeyboardEvent) => e.shiftKey && setTimeout(update, 0);
    const onChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) setAt(null);
    };
    const hide = () => setAt(null);
    document.addEventListener("mouseup", onUp);
    document.addEventListener("keyup", onKey);
    document.addEventListener("selectionchange", onChange);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("keyup", onKey);
      document.removeEventListener("selectionchange", onChange);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);
  if (!at) return null;
  const problem = citeProblem(threadId, at.text);
  return (
    <button
      type="button"
      // Keep the selection while pressing.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        const id = addCitation(threadId, at.itemId, at.text);
        window.getSelection()?.removeAllRanges();
        setAt(null);
        if (id) onCited(id);
      }}
      disabled={problem !== null}
      title={problem ?? "Cite selection in composer"}
      className="fixed z-50 inline-flex h-8 -translate-x-1/2 -translate-y-[calc(100%+6px)] animate-pop-in items-center gap-1.5 rounded-full bg-[#141414] px-3 text-[14px] font-medium text-[#fcfcfc] shadow-pop hover:bg-black disabled:opacity-60"
      style={{ left: at.x, top: at.y }}
    >
      <Quote className="size-3.5" aria-hidden />
      {problem === "Selection is too long to cite" ? "Too long to cite" : "Cite"}
    </button>
  );
}

/** Citations waiting in the composer, each with an optional comment. */
export function PendingCitations({
  threadId,
  focusId,
  onFocused,
  onDone,
  onSend,
}: {
  threadId: string;
  /** A just-added citation whose comment should take focus. */
  focusId: string | null;
  onFocused: () => void;
  /** Enter in a comment: back to the message. */
  onDone: () => void;
  /** Ctrl/⌘+Enter in a comment: send. */
  onSend: () => void;
}) {
  const citations = useCitations((s) => s[threadId]);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  useEffect(() => {
    if (!focusId) return;
    inputs.current.get(focusId)?.focus();
    onFocused();
  }, [focusId, onFocused]);
  if (!citations?.length) return null;
  return (
    <div className="mb-2 flex flex-col gap-1.5" aria-label="Citations">
      {citations.map((c) =>
        c.whole ? (
          <div key={c.id} className="flex items-center gap-2 rounded-xl bg-card px-2.5 py-2">
            <Reply className="size-4 shrink-0 text-ink-40" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-[14px] leading-[20px] text-ink-60">
              <span className="text-ink">Replying to</span> {plainLine(c.text)}
            </span>
            <button
              type="button"
              onClick={() => removeCitation(threadId, c.id)}
              aria-label="Don't reply to it"
              className="rounded-md p-0.5 text-ink-40 hover:bg-hover hover:text-ink"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ) : (
          <div key={c.id} className="flex items-start gap-2 rounded-xl bg-card px-2.5 py-2">
            <div className="min-w-0 flex-1">
              <div className="line-clamp-2 border-l-2 border-ink-15 pl-2 text-[13.5px] leading-[20px] text-ink-60">
                {c.text}
              </div>
              <input
                ref={(el) => {
                  if (el) inputs.current.set(c.id, el);
                  else inputs.current.delete(c.id);
                }}
                value={c.comment}
                onChange={(e) => setCitationComment(threadId, c.id, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.shiftKey) return;
                  e.preventDefault();
                  if (e.metaKey || e.ctrlKey) onSend();
                  else onDone();
                }}
                placeholder="Add an optional comment…"
                aria-label="Comment on selected text"
                title="Enter to save; Ctrl/⌘+Enter to save and send"
                className="mt-1 w-full bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-40"
              />
            </div>
            <button
              type="button"
              onClick={() => removeCitation(threadId, c.id)}
              aria-label="Remove citation"
              className="mt-0.5 rounded-md p-0.5 text-ink-40 hover:bg-hover hover:text-ink"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ),
      )}
    </div>
  );
}

/** A sent message's citations; clicking one shows the reply it quotes. */
export function SentCitations({ citations }: { citations: ReadonlyArray<Citation> }) {
  return (
    <div className="flex w-full flex-col items-end gap-1">
      {citations.map((c, i) => (
        <button
          key={i}
          type="button"
          onClick={() => jumpToReply(c.itemId)}
          title="Go to quoted response"
          className="max-w-full rounded-xl bg-card px-2.5 py-1.5 text-left hover:bg-hover"
        >
          {c.whole ? (
            <span className="flex items-center gap-1.5 text-[13.5px] leading-[20px] text-ink-60">
              <Reply className="size-3.5 shrink-0" aria-label="In reply to" />
              <span className="truncate">{plainLine(c.text)}</span>
            </span>
          ) : (
            <span className="line-clamp-2 border-l-2 border-ink-15 pl-2 text-[13.5px] leading-[20px] text-ink-60">
              {c.text}
            </span>
          )}
          {c.comment ? (
            <span className="mt-0.5 block text-[14px] leading-[20px] text-ink">{c.comment}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/** Scrolls to a message and rings it for a moment. */
export function flash(message: Element, behavior: ScrollBehavior = "instant") {
  message.scrollIntoView({ block: "center", behavior });
  message.classList.remove("cite-flash");
  void message.clientWidth; // restart the animation
  message.classList.add("cite-flash");
}

function jumpToReply(itemId: string) {
  const el = document.querySelector<HTMLElement>(`[data-cite-item="${CSS.escape(itemId)}"]`);
  if (!el) {
    toast("Scroll up to load the cited response, then try again.");
    return;
  }
  flash(el, "smooth");
}
