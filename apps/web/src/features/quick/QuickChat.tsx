import type { Bot } from "@open-bot/contracts";
import { ArrowUp, ChevronDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { cx, Spinner } from "../../components/ui.tsx";
import { useGatewayStream } from "@open-bot/client/rpc/hooks";
import { call } from "@open-bot/client/rpc/gateway";
import { sendMessage } from "@open-bot/client/state/sending";
import { errorText } from "@open-bot/client/state/actions";
import { applyActivity, latestThreadOfBot, useActivity } from "@open-bot/client/state/activity";
import { rosterOrder, usePinned } from "@open-bot/client/state/roster";
import { useConnection } from "@open-bot/client/state/connection";
import { readJson, writeJson } from "@open-bot/client/lib/storage";

const LAST_BOT = "open-bot.quickBot";
const isString = (v: unknown): v is string => typeof v === "string";

/**
 * The desktop app's quick chat bar: Alt+Space anywhere, pick a bot,
 * type, Enter. The message goes to the bot's chat and the main window opens it.
 */
export function QuickChat() {
  const status = useConnection((s) => s.status);
  const bots = useActivity((s) => s.bots);
  const threads = useActivity((s) => s.threads);
  const pinned = usePinned((s) => s.ids);
  const ordered = useMemo(
    () => rosterOrder(Object.values(bots), Object.values(threads), pinned),
    [bots, threads, pinned],
  );
  const [botId, setBotId] = useState<string | null>(() => readJson(LAST_BOT, null, isString));
  const bot = (botId ? bots[botId] : undefined) ?? ordered[0];
  const [text, setText] = useState("");
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useGatewayStream({
    open: (client) => client["activity.subscribe"](),
    onItem: applyActivity,
    deps: [],
    retryMs: 2000,
  });

  useEffect(() => {
    const focus = () => {
      setPicking(false);
      setError(null);
      requestAnimationFrame(() => input.current?.focus());
    };
    focus();
    return window.openBot?.onQuickShown?.(focus);
  }, []);

  const hide = () => void window.openBot?.quickHide?.();
  const choose = (next: Bot) => {
    setBotId(next.id);
    writeJson(LAST_BOT, next.id);
    setPicking(false);
    requestAnimationFrame(() => input.current?.focus());
  };

  const send = async () => {
    const body = text.trim();
    if (!body || !bot || sending) return;
    setSending(true);
    setError(null);
    try {
      const threadId =
        latestThreadOfBot(useActivity.getState().threads, bot.id)?.id ??
        (await call((c) => c["threads.create"]({ botId: bot.id, title: null }))).id;
      await sendMessage(threadId, [body], { text: body });
      setText("");
      await window.openBot?.quickDone?.(threadId);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="flex h-dvh flex-col items-stretch p-3"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          if (picking) setPicking(false);
          else hide();
        }
      }}
    >
      <div className="flex flex-col overflow-hidden rounded-[22px] bg-panel shadow-modal">
        <div className="flex items-end gap-2 p-2">
          <button
            type="button"
            onClick={() => setPicking(!picking)}
            aria-expanded={picking}
            aria-label={bot ? `Talking to ${bot.name}. Change bot` : "Choose a bot"}
            title="Change bot (Tab)"
            className="avatar-host flex h-10 shrink-0 items-center gap-1 rounded-full py-1 pr-2 pl-1 hover:bg-hover"
          >
            {bot ? <BlobAvatar avatar={bot.avatar} size={32} seed={bot.id} /> : <Spinner />}
            <ChevronDown className="size-3.5 text-ink-40" />
          </button>
          <textarea
            ref={input}
            rows={1}
            value={text}
            disabled={sending}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              } else if (e.key === "Tab" && ordered.length > 1) {
                e.preventDefault();
                const i = ordered.findIndex((b) => b.id === bot?.id);
                const next = ordered[(i + (e.shiftKey ? -1 : 1) + ordered.length) % ordered.length];
                if (next) choose(next);
              }
            }}
            placeholder={
              status !== "connected"
                ? "Connecting to your gateway…"
                : bot
                  ? `Ask ${bot.name}…`
                  : "No bots yet"
            }
            className="max-h-40 min-h-10 min-w-0 flex-1 resize-none self-center bg-transparent py-2.5 text-[17px] leading-[22px] outline-none placeholder:text-ink-40 focus-visible:outline-none"
          />
          <button
            type="button"
            aria-label="Send"
            disabled={!text.trim() || !bot || sending}
            onClick={() => void send()}
            className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-fg transition-opacity disabled:opacity-30"
          >
            {sending ? <Spinner className="size-4" /> : <ArrowUp className="size-[18px]" />}
          </button>
        </div>
        {error ? <div className="px-4 pb-3 text-[14px] text-red">{error}</div> : null}
        {picking ? (
          <ul className="max-h-64 overflow-y-auto border-t border-ink-10 p-1.5" aria-label="Bots">
            {ordered.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => choose(b)}
                  className={cx(
                    "avatar-host flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-hover",
                    b.id === bot?.id && "bg-selected",
                  )}
                >
                  <BlobAvatar avatar={b.avatar} size={28} seed={b.id} />
                  <span className="truncate text-[15px] font-medium">{b.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="mt-2 text-center text-[12px] text-white/70 [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">
        Enter to send · Tab to switch bot · Esc to close
      </div>
    </div>
  );
}
