import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { overlayRoot } from "./ui.tsx";

const DELAY_MS = 450;
/** Moving on to the next button right after a tip shows its tip at once, as on a toolbar. */
const WARM_MS = 400;

/**
 * Draws every `title` in the app's own style instead of the OS's yellow or square box. While the
 * pointer is on an element its `title` moves aside (the browser would show its own too) and comes
 * back when it leaves. Elements named only by their title keep that name as an aria-label meanwhile.
 */
export function TooltipHost() {
  const [tip, setTip] = useState<{ text: string; box: DOMRect } | null>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    let text = "";
    let named = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hiddenAt = 0;

    const leave = () => {
      clearTimeout(timer);
      if (!current) return;
      // Changed by React while the tip was up ("Copy" → "Copied"): keep the new one.
      if (!current.hasAttribute("title")) current.setAttribute("title", text);
      if (named) current.removeAttribute("aria-label");
      current = null;
      setTip((t) => {
        if (t) hiddenAt = Date.now();
        return null;
      });
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = (e.target as Element | null)?.closest?.<HTMLElement>("[title]");
      if (current && (el === current || current.contains(e.target as Node))) {
        if (!el || el === current) return;
      }
      leave();
      const title = el?.getAttribute("title")?.trim();
      if (!el || !title || el.closest("iframe, svg")) return;
      current = el;
      text = title;
      named = !el.hasAttribute("aria-label") && !el.textContent?.trim();
      if (named) el.setAttribute("aria-label", title);
      el.removeAttribute("title");
      timer = setTimeout(
        () => {
          if (current !== el || !el.isConnected) return;
          setTip({ text, box: el.getBoundingClientRect() });
        },
        Date.now() - hiddenAt < WARM_MS ? 0 : DELAY_MS,
      );
    };
    const out = (e: PointerEvent) => {
      if (current && !current.contains(e.relatedTarget as Node | null)) leave();
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", out);
    // Pressing, typing or scrolling means the user has moved on.
    document.addEventListener("pointerdown", leave, true);
    document.addEventListener("keydown", leave, true);
    document.addEventListener("scroll", leave, true);
    window.addEventListener("blur", leave);
    return () => {
      leave();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", out);
      document.removeEventListener("pointerdown", leave, true);
      document.removeEventListener("keydown", leave, true);
      document.removeEventListener("scroll", leave, true);
      window.removeEventListener("blur", leave);
    };
  }, []);

  return tip ? <Tip key={`${tip.text}:${tip.box.left}:${tip.box.top}`} {...tip} /> : null;
}

function Tip({ text, box }: { text: string; box: DOMRect }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    const below = box.bottom + 6;
    setPos({
      left: Math.max(6, Math.min(box.left + box.width / 2 - w / 2, window.innerWidth - w - 6)),
      top: below + h > window.innerHeight - 6 ? Math.max(6, box.top - h - 6) : below,
    });
  }, [box]);
  // "Search (Ctrl+K)": the shortcut reads as a key cap.
  const keys = /^(.*\S) \(((?:Ctrl\+|⌘|⌥|⇧|Alt\+|Shift\+)?[^()\s]{1,12})\)$/s.exec(text);
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      style={pos ?? { left: -9999, top: -9999 }}
      className="pointer-events-none fixed z-[80] max-w-[320px] animate-fade-in rounded-lg bg-elevated px-2 py-1 text-[13px] leading-[18px] break-words whitespace-pre-line text-ink shadow-pop"
    >
      {keys ? (
        <>
          {keys[1]}
          <span className="ml-1.5 text-ink-40">{keys[2]}</span>
        </>
      ) : (
        text
      )}
    </div>,
    overlayRoot(),
  );
}
