import type { ChatItem } from "@open-bot/client/state/threadReducer";
import { call } from "@open-bot/client/rpc/gateway";
import { errorText } from "@open-bot/client/state/actions";
import { Ban, Check, KeyRound } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui.tsx";

type SecretItem = Extract<ChatItem, { type: "secret" }>;

/**
 * A bot asking for a secret (T3 Code's private card). What's typed goes straight to the gateway,
 * which hands the bot a file to read in its command; it never appears in the chat.
 */
export function SecretCard({ item, threadId }: { item: SecretItem; threadId: string }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"send" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (item.status) {
    const provided = item.status === "provided";
    return (
      <div className="flex max-w-[85%] min-w-0 items-center gap-1.5 px-1 text-[14px] leading-[20px] text-ink-40 sm:max-w-[75%]">
        {provided ? (
          <Check className="size-3.5 shrink-0" />
        ) : (
          <Ban className="size-3.5 shrink-0 [stroke-width:1.5]" />
        )}
        <span className="shrink-0 text-ink-60">
          {provided ? "Provided" : item.status === "expired" ? "Not answered" : "Declined"}
        </span>
        <span className="min-w-0 truncate">· {item.label}</span>
      </div>
    );
  }

  const answer = async (send: boolean) => {
    setBusy(send ? "send" : "decline");
    setError(null);
    try {
      await call((c) =>
        c["threads.provideSecret"]({
          threadId,
          requestId: item.requestId,
          values: send ? values : null,
        }),
      );
      setValues({});
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  };
  const complete = item.fields.every((f) => values[f.name]);

  return (
    <form
      aria-label="Secret requested"
      className="w-full animate-rise-in rounded-2xl bg-card p-3 sm:max-w-[75%]"
      onSubmit={(e) => {
        e.preventDefault();
        if (complete && !busy) void answer(true);
      }}
    >
      <div className="flex items-center gap-2 text-[15px] leading-[22px] font-semibold">
        <KeyRound className="size-4 shrink-0 text-ink-60" aria-hidden />
        {item.label}
      </div>
      {item.reason ? (
        <p className="mt-1 text-[14px] leading-[20px] text-ink-60">{item.reason}</p>
      ) : null}
      <div className="mt-3 flex flex-col gap-2">
        {item.fields.map((f, i) => (
          <label key={f.name} className="flex flex-col gap-1">
            {item.fields.length > 1 ? (
              <span className="text-[13.5px] text-ink-60">{f.label}</span>
            ) : null}
            <input
              type="password"
              autoComplete="off"
              autoFocus={i === 0}
              aria-label={f.label}
              value={values[f.name] ?? ""}
              onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              disabled={busy !== null}
              className="h-9 rounded-lg bg-panel px-3 text-[15px] text-ink outline-none shadow-[inset_0_0_0_0.5px_var(--ink-15)] focus:shadow-[inset_0_0_0_1px_var(--ink-40)]"
            />
          </label>
        ))}
      </div>
      <p className="mt-2 text-[13px] leading-[18px] text-ink-40">
        Only the bot's command reads it, from a temporary file. It's never shown in the chat or to
        the AI, and it's deleted when the bot's turn ends.
      </p>
      {error ? <p className="mt-2 text-[14px] leading-[20px] text-red">{error}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          loading={busy === "send"}
          disabled={!complete || busy !== null}
        >
          Provide
        </Button>
        <Button
          type="button"
          variant="ghost"
          loading={busy === "decline"}
          disabled={busy !== null}
          onClick={() => void answer(false)}
        >
          Decline
        </Button>
      </div>
    </form>
  );
}
