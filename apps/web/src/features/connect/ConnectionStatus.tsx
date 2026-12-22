import { useEffect, useState } from "react";

import { Spinner } from "../../components/ui.tsx";
import { retryNow } from "@open-bot/client/rpc/gateway";
import { useConnection } from "@open-bot/client/state/connection";

/** Seconds until the next reconnect attempt, ticking. */
export function useRetryCountdown(): number | null {
  const nextRetryAt = useConnection((s) => s.nextRetryAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (nextRetryAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [nextRetryAt]);
  return nextRetryAt === null ? null : Math.max(0, Math.ceil((nextRetryAt - now) / 1000));
}

const GRACE_MS = 1500;

/**
 * Floating top-center "Reconnecting" pill. Brief blips (under ~1.5s) show nothing.
 * Clicking it retries immediately.
 */
export function ReconnectPill() {
  const status = useConnection((s) => s.status);
  const down = status === "reconnecting" || status === "connecting";
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!down) return;
    const id = setTimeout(() => setShow(true), GRACE_MS);
    return () => {
      clearTimeout(id);
      setShow(false);
    };
  }, [down]);

  if (!show || !down) return null;
  return (
    <button
      type="button"
      onClick={retryNow}
      title="Retry now"
      role="status"
      className="fixed top-2.5 left-1/2 z-[60] inline-flex h-10 -translate-x-1/2 animate-pop-in items-center gap-2.5 rounded-full bg-computer-bar pr-4 pl-3 text-[14px] font-medium text-white shadow-pop"
    >
      <Spinner className="size-5 border-2 opacity-80" />
      Reconnecting
    </button>
  );
}
