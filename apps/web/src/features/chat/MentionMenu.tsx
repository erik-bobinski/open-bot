import type { Bot } from "@open-bot/contracts";
import { mentionToken, type MentionToken } from "@open-bot/client/lib/mentionToken";
import { UsersRound } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { cx } from "../../components/ui.tsx";

interface Choice {
  readonly id: string;
  /** What goes after the @. */
  readonly name: string;
  readonly bot?: Bot;
  /** Not in the group: sending offers to add it. */
  readonly outside: boolean;
}

export interface MentionMenuState {
  readonly choices: ReadonlyArray<Choice>;
  readonly index: number;
  readonly setIndex: (index: number) => void;
  readonly pick: (choice: Choice) => void;
  /** Re-reads what's before the caret. */
  readonly track: () => void;
  readonly close: () => void;
  /** True when the menu used the key. */
  readonly onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

/** The @ menu over a group's composer: typing @ lists its bots, everyone, and bots it could add. */
export function useMentionMenu(
  textarea: RefObject<HTMLTextAreaElement | null>,
  text: string,
  who: { readonly members: ReadonlyArray<Bot>; readonly others: ReadonlyArray<Bot> } | undefined,
  setText: (text: string) => void,
): MentionMenuState {
  const [token, setToken] = useState<MentionToken | null>(null);
  const [index, setIndex] = useState(0);
  // Esc closes it for this @ only.
  const dismissed = useRef<number | null>(null);
  const caret = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (caret.current === null) return;
    textarea.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [text, textarea]);

  const track = () => {
    const el = textarea.current;
    if (!who || !el || el.selectionStart !== el.selectionEnd) return setToken(null);
    const next = mentionToken(el.value, el.selectionStart);
    if (next?.start !== dismissed.current) dismissed.current = null;
    if (next?.start !== token?.start || next?.query !== token?.query) setIndex(0);
    setToken(next && next.start !== dismissed.current ? next : null);
  };

  const choices: Choice[] = [];
  if (token && who) {
    const q = token.query.toLowerCase();
    const fits = (name: string) => {
      const n = name.toLowerCase();
      return n !== q && (n.startsWith(q) || n.split(/\s+/).some((word) => word.startsWith(q)));
    };
    if (who.members.length > 1 && fits("everyone"))
      choices.push({ id: "everyone", name: "everyone", outside: false });
    for (const bot of who.members)
      if (fits(bot.name)) choices.push({ id: bot.id, name: bot.name, bot, outside: false });
    for (const bot of who.others)
      if (fits(bot.name)) choices.push({ id: bot.id, name: bot.name, bot, outside: true });
  }

  const pick = (choice: Choice) => {
    if (!token) return;
    const before = `${text.slice(0, token.start)}@${choice.name} `;
    caret.current = before.length;
    setText(before + text.slice(token.start + 1 + token.query.length).replace(/^ /, ""));
    setToken(null);
    textarea.current?.focus({ preventScroll: true });
  };
  const at = Math.min(index, choices.length - 1);

  return {
    choices,
    index: at,
    setIndex,
    pick,
    track,
    close: () => setToken(null),
    onKeyDown: (e) => {
      if (!choices.length || e.nativeEvent.isComposing) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp")
        setIndex((at + (e.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length);
      else if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") pick(choices[at]!);
      else if (e.key === "Escape") {
        dismissed.current = token?.start ?? null;
        setToken(null);
      } else return false;
      e.preventDefault();
      return true;
    },
  };
}

export function MentionMenu({ menu }: { menu: MentionMenuState }) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [menu.index, menu.choices.length]);
  if (!menu.choices.length) return null;
  const firstOutside = menu.choices.findIndex((c) => c.outside);
  return (
    <div
      ref={list}
      role="listbox"
      aria-label="Mention"
      // The composer keeps the focus.
      onMouseDown={(e) => e.preventDefault()}
      className="absolute bottom-full left-0 z-20 mb-2 max-h-[300px] w-[min(360px,100%)] animate-pop-in overflow-y-auto rounded-2xl bg-elevated p-1.5 shadow-pop"
    >
      {menu.choices.map((choice, i) => (
        <div key={choice.id}>
          {i === firstOutside ? (
            <div className="px-2 pt-1.5 pb-0.5 text-[12px] leading-[18px] text-ink-40">
              Not in this chat
            </div>
          ) : null}
          <div
            role="option"
            aria-selected={i === menu.index}
            onPointerMove={() => i !== menu.index && menu.setIndex(i)}
            onClick={() => menu.pick(choice)}
            className={cx(
              "avatar-host flex h-[34px] cursor-pointer items-center gap-2 rounded-[10px] px-2 text-[14px] leading-[18px]",
              i === menu.index && "bg-hover",
            )}
          >
            {choice.bot ? (
              <BlobAvatar avatar={choice.bot.avatar} size={20} state="idle" seed={choice.id} />
            ) : (
              <span className="grid size-5 place-items-center">
                <UsersRound className="size-4 text-ink-60 [stroke-width:1.5]" />
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{choice.bot ? choice.name : "Everyone"}</span>
            {choice.outside ? <span className="text-[12px] text-ink-40">Add</span> : null}
          </div>
        </div>
      ))}
    </div>
  );
}
