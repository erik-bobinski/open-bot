import { useEffect, useRef, useState } from "react";

import { readJson, writeJson } from "../lib/storage.ts";
import { platform } from "../platform.ts";
import { connectWith } from "./gateway.ts";
import { normalizeUrl } from "./settings.ts";

/**
 * Device pairing against the gateway's plain-HTTP endpoints (no token needed yet):
 * request → show the code → poll until someone approves it on a paired device or the host.
 * Bodies go as text/plain so the cross-origin POST from the desktop app skips CORS preflight.
 */
export interface PairingTicket {
  readonly requestId: string;
  readonly secret: string;
  readonly code: string;
  readonly expiresAt: number;
}

const isTicket = (v: unknown): v is PairingTicket => {
  if (v === null || typeof v !== "object") return false;
  const { requestId, secret, code, expiresAt } = v as Partial<Record<keyof PairingTicket, unknown>>;
  return (
    typeof requestId === "string" &&
    typeof secret === "string" &&
    typeof code === "string" &&
    typeof expiresAt === "number"
  );
};

export type PairingStatus =
  | { readonly status: "pending" }
  | { readonly status: "approved"; readonly token: string }
  | { readonly status: "denied" }
  | { readonly status: "expired" };

export const formatCode = (code: string): string =>
  code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code;

export async function requestPairing(url: string, deviceName: string): Promise<PairingTicket> {
  let response: Response;
  try {
    response = await fetch(`${normalizeUrl(url)}/api/pair/request`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ name: deviceName }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error("Couldn't reach the gateway. Check the URL and that you're on the tailnet.");
  }
  if (!response.ok)
    throw new Error(
      `The gateway refused the request (HTTP ${response.status}). Is this an open-bot gateway?`,
    );
  // Any other web server at that address answers too, with a page of its own.
  const ticket: unknown = await response.json().catch(() => null);
  if (!isTicket(ticket))
    throw new Error(
      "Something answered, but it isn't an open-bot gateway. Check the URL and port.",
    );
  return ticket;
}

export async function pollPairing(url: string, ticket: PairingTicket): Promise<PairingStatus> {
  const query = `requestId=${encodeURIComponent(ticket.requestId)}&secret=${encodeURIComponent(ticket.secret)}`;
  const response = await fetch(`${normalizeUrl(url)}/api/pair/status?${query}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as PairingStatus;
}

/** A recognisable default name for the pairing request. */
export const defaultDeviceName = (): Promise<string> => platform().deviceName();

/**
 * The request we're waiting on, remembered across launches: approving usually means switching to
 * another app or machine, and a phone may suspend or kill this one meanwhile. On the next launch
 * we pick the request back up and collect the token (the gateway keeps it for the holder of the
 * secret until it's first used).
 */
const PENDING_KEY = "open-bot.pendingPairing";
/** How long after the code expires a remembered request is still worth asking about. */
const RESUME_GRACE_MS = 10 * 60_000;

interface PendingPairing {
  readonly url: string;
  readonly ticket: PairingTicket;
}

const isPendingPairing = (v: unknown): v is PendingPairing => {
  if (v === null || typeof v !== "object") return false;
  const { url, ticket } = v as { url?: unknown; ticket?: unknown };
  return typeof url === "string" && isTicket(ticket);
};

const loadPending = (): PendingPairing | null => {
  const saved = readJson<PendingPairing | null>(PENDING_KEY, null, isPendingPairing);
  return saved && Date.now() < saved.ticket.expiresAt + RESUME_GRACE_MS ? saved : null;
};
const savePending = (pending: PendingPairing | null) => writeJson(PENDING_KEY, pending);

export type PairingState =
  | { readonly phase: "idle" }
  | { readonly phase: "requesting" }
  | { readonly phase: "waiting"; readonly ticket: PairingTicket }
  | { readonly phase: "failed"; readonly message: string };

/**
 * Request access → show the code → poll until it's approved, denied or expired, or the user
 * cancels. Resumes a request left waiting by an earlier launch.
 */
export function usePairing(url: string) {
  const [resumed] = useState(loadPending);
  const [state, setState] = useState<PairingState>(() =>
    resumed ? { phase: "waiting", ticket: resumed.ticket } : { phase: "idle" },
  );
  const generation = useRef(0);

  const settle = (gen: number, next: PairingState) => {
    if (gen !== generation.current) return;
    savePending(null);
    setState(next);
  };

  const poll = async (gen: number, base: string, ticket: PairingTicket, quietExpiry: boolean) => {
    while (gen === generation.current) {
      try {
        const result = await pollPairing(base, ticket);
        if (gen !== generation.current) return;
        if (result.status === "approved") {
          // Saved before the request is forgotten, so a kill in between still leaves us paired.
          await connectWith({ url: base, token: result.token });
          settle(gen, { phase: "idle" });
          return;
        }
        if (result.status === "denied") {
          settle(gen, { phase: "failed", message: "The request was denied on the gateway." });
          return;
        }
        if (result.status === "expired") {
          // A remembered request the gateway no longer knows (restarted, or already used) isn't
          // worth an error: just offer Request access again.
          settle(
            gen,
            quietExpiry
              ? { phase: "idle" }
              : { phase: "failed", message: "The code expired. Request a new one." },
          );
          return;
        }
      } catch {
        // transient network error: keep polling
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  };

  const start = async () => {
    const gen = ++generation.current;
    const base = normalizeUrl(url);
    if (!base) return;
    setState({ phase: "requesting" });
    let ticket: PairingTicket;
    try {
      ticket = await requestPairing(base, await defaultDeviceName());
    } catch (error) {
      if (gen === generation.current)
        setState({ phase: "failed", message: (error as Error).message });
      return;
    }
    if (gen !== generation.current) return;
    savePending({ url: base, ticket });
    setState({ phase: "waiting", ticket });
    await new Promise((r) => setTimeout(r, 2000));
    await poll(gen, base, ticket, false);
  };

  const cancel = () => {
    generation.current += 1;
    savePending(null);
    setState({ phase: "idle" });
  };

  useEffect(() => {
    // Whatever is saved now, not just what was there at first render: if this effect runs again
    // (Fast Refresh, Strict Mode) its cleanup has stopped the poll `start` began, and the screen
    // would sit on "Waiting for approval…" forever after the request was approved.
    const pending = loadPending();
    if (pending) void poll(++generation.current, pending.url, pending.ticket, true);
    return () => void (generation.current += 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  return { state, start, cancel, url: resumed?.url ?? null };
}
