import { useEffect, useRef, useState } from "react";
import type * as Stream from "effect/Stream";

import { useConnection } from "../state/connection.ts";
import { runStream } from "./gateway.ts";
import type { GatewayClient } from "./session.ts";

export const useClient = (): GatewayClient | null => useConnection((s) => s.client);
export const useIsConnected = (): boolean => useConnection((s) => s.client !== null);

export interface GatewayStreamOptions<A> {
  /** Return `null` to stay idle (e.g. nothing selected). Re-read on every (re)subscribe. */
  readonly open: (client: GatewayClient) => Stream.Stream<A, unknown> | null;
  readonly onItem: (item: A) => void;
  /** Resubscribes when any of these change, and after every reconnect. */
  readonly deps: ReadonlyArray<unknown>;
  /** Retry delay when the stream fails while the connection is still up. */
  readonly retryMs?: number;
}

/**
 * Keeps a streaming RPC subscribed for as long as the component is mounted and connected.
 * The fiber is interrupted on unmount, dependency change, and when the client is replaced.
 * Returns the last stream error (cleared on the next successful item).
 */
export function useGatewayStream<A>(options: GatewayStreamOptions<A>): string | null {
  const client = useClient();
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (!client) return;
    const stream = latest.current.open(client);
    if (!stream) return;
    let sawError = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const cancel = runStream(stream, {
      onItem: (item) => {
        if (sawError) return;
        setError(null);
        latest.current.onItem(item);
      },
      onError: (message) => {
        sawError = true;
        setError(message);
        const retryMs = latest.current.retryMs;
        if (retryMs !== undefined && useConnection.getState().client === client) {
          retryTimer = setTimeout(() => setRetryTick((n) => n + 1), retryMs);
        }
      },
    });
    return () => {
      clearTimeout(retryTimer);
      cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, retryTick, ...options.deps]);

  return error;
}
