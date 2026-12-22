import { REACTIONS } from "@open-bot/contracts";
import { react } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { useThreadViews } from "@open-bot/client/state/threads";
import { shownReactions } from "@open-bot/client/state/transcript";
import { SmilePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cx } from "../../components/ui.tsx";

const useReactions = (threadId: string, itemId: string) =>
  useThreadViews((s) => s[threadId]?.reactions[itemId]);

/** The emojis on a message, on its lower edge. Yours goes with a click. */
export function ReactionChips({
  threadId,
  itemId,
  yours,
}: {
  threadId: string;
  itemId: string;
  /** It's a message of yours: the chips are the bots'. */
  yours: boolean;
}) {
  const reactions = useReactions(threadId, itemId);
  const bots = useActivity((s) => s.bots);
  const botId = useActivity((s) => s.threads[threadId]?.botId);
  const shown = shownReactions(
    reactions,
    (who) => bots[who === "bot" ? (botId ?? "") : who]?.name ?? "A bot",
  );
  if (!shown.length) return null;
  return (
    <div className={cx("relative z-[1] -mt-2 flex gap-1", yours ? "mr-3 self-end" : "ml-3")}>
      {shown.map(({ emoji, by, mine }) => {
        const chip =
          "inline-flex h-6 min-w-7 animate-pop-in items-center justify-center rounded-full bg-elevated px-1.5 text-[13px] leading-none shadow-[0_0_0_0.5px_var(--line-strong),0_0_0_2.5px_var(--panel)]";
        return mine ? (
          <button
            key={emoji}
            type="button"
            className={cx(chip, "hover:bg-elevated-hover")}
            title={`${by} · click to take it back`}
            aria-label={`${emoji} by ${by}. Take it back`}
            onClick={() => void react(threadId, itemId, emoji)}
          >
            {emoji}
          </button>
        ) : (
          <span key={emoji} className={chip} title={by} role="img" aria-label={`${emoji} by ${by}`}>
            {emoji}
          </span>
        );
      })}
    </div>
  );
}

/** Button that opens the emojis to react with. */
export function ReactButton({
  threadId,
  itemId,
  className,
}: {
  threadId: string;
  itemId: string;
  className: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  /** Opened with a key: the keyboard goes to the emojis, and back to the message after. */
  const byKey = useRef(false);
  const mine = useReactions(threadId, itemId)?.user;
  const shut = () => {
    setOpen(false);
    if (byKey.current) box.current?.closest<HTMLElement>("[tabindex='0']")?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const emojis = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
    if (byKey.current) (emojis.find((emoji) => emoji.ariaChecked === "true") ?? emojis[0])?.focus();
    const close = (e: Event) => {
      if (!(e instanceof KeyboardEvent)) {
        if (!box.current?.contains(e.target as Node)) setOpen(false);
        return;
      }
      if (e.key === "Escape") return shut();
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (step)
        emojis.at((emojis.indexOf(e.target as HTMLElement) + step) % emojis.length)?.focus();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={box} className="relative inline-flex">
      <button
        type="button"
        tabIndex={-1}
        aria-label="React"
        aria-haspopup="menu"
        aria-expanded={open}
        title="React (E)"
        onClick={(e) => {
          byKey.current = e.detail === 0;
          setOpen(!open);
        }}
        className={cx(className, open && "opacity-100 bg-hover text-ink")}
      >
        <SmilePlus className="size-4" />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Reactions"
          className="absolute bottom-full left-1/2 z-20 mb-1.5 flex -translate-x-1/2 animate-pop-in gap-0.5 rounded-full bg-elevated p-1 shadow-pop"
        >
          {REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              role="menuitemradio"
              aria-checked={mine === emoji}
              aria-label={emoji}
              onClick={() => {
                shut();
                void react(threadId, itemId, emoji);
              }}
              className={cx(
                "inline-flex size-9 items-center justify-center rounded-full text-[19px] leading-none transition-transform duration-100 hover:scale-115 hover:bg-hover",
                mine === emoji && "bg-selected",
              )}
            >
              {emoji}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
