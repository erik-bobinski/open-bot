import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

import { useConnection } from "../state/connection.ts";
import { describeError } from "./errors.ts";
import { probeAuth } from "./probe.ts";
import { runSession, SessionError, type GatewayClient } from "./session.ts";
import { loadSettings, saveSettings, socketUrl, type ConnectionSettings } from "./settings.ts";

/**
 * GatewayClient facade for React: plain functions over one long-lived connection loop.
 * The loop owns one `runSession` at a time and reconnects with capped exponential backoff.
 */
let loopFiber: Fiber.Fiber<unknown, unknown> | null = null;

const backoffMs = (attempt: number) =>
  Math.min(10_000, 500 * 1.7 ** attempt) * (0.85 + Math.random() * 0.3);

const connectionLoop = (settings: ConnectionSettings, again: boolean) =>
  Effect.gen(function* () {
    const url = socketUrl(settings);
    let everConnected = again;
    let attempt = 0;
    while (true) {
      useConnection.setState({
        status: everConnected ? "reconnecting" : attempt === 0 ? "connecting" : "failed",
        client: null,
        nextRetryAt: null,
        attempt,
      });
      const exit = yield* Effect.exit(
        runSession(url, (client, info) => {
          everConnected = true;
          attempt = 0;
          useConnection.setState({
            status: "connected",
            client,
            serverInfo: info,
            error: null,
            attempt: 0,
            nextRetryAt: null,
          });
        }),
      );
      const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null;
      const message =
        failure instanceof SessionError
          ? failure.message
          : describeError(failure ?? "Disconnected");
      const delay = backoffMs(attempt);
      attempt += 1;
      useConnection.setState({
        status: everConnected ? "reconnecting" : "failed",
        client: null,
        error: message,
        attempt,
        nextRetryAt: Date.now() + delay,
      });
      // A gateway that's back but turns this device away won't change its mind: "Reconnecting" would
      // be there for good. The Connect screen says why, and offers to ask for access again.
      const refused = everConnected && failure instanceof SessionError && !failure.opened;
      const [answer] = yield* Effect.all(
        [
          refused ? Effect.promise(() => probeAuth(settings)) : Effect.succeed(null),
          Effect.sleep(delay),
        ],
        { concurrency: "unbounded" },
      );
      if (answer?.kind === "unauthorized" || answer?.kind === "protocol") everConnected = false;
    }
  });

function stopLoop(): void {
  if (loopFiber) {
    const fiber = loopFiber;
    loopFiber = null;
    Effect.runFork(Fiber.interrupt(fiber));
  }
}

/** Starts (or restarts) the connection loop for `settings`. */
export function connect(settings: ConnectionSettings): void {
  stopLoop();
  useConnection.setState({ settings, error: null, serverInfo: null, client: null });
  loopFiber = Effect.runFork(connectionLoop(settings, false));
}

/** Drops the connection and returns to the Connect screen (keeps the saved settings). */
export function disconnect(): void {
  stopLoop();
  useConnection.setState({ status: "unconfigured", client: null, nextRetryAt: null });
}

/** Retry immediately instead of waiting out the backoff. */
export function retryNow(): void {
  const { settings, status } = useConnection.getState();
  if (!settings) return;
  if (status !== "reconnecting") return connect(settings);
  // Still the same connection, so the chats stay on screen if it doesn't work this time either.
  stopLoop();
  loopFiber = Effect.runFork(connectionLoop(settings, true));
}

export async function connectWith(settings: ConnectionSettings): Promise<void> {
  try {
    await saveSettings(settings);
  } catch {
    // Saving is best-effort; still try the connection.
  }
  connect(settings);
}

export async function boot(): Promise<void> {
  const settings = await loadSettings();
  if (settings) connect(settings);
  else useConnection.setState({ status: "unconfigured" });
}

export class NotConnectedError extends Error {
  constructor() {
    super("Not connected to the gateway.");
  }
}

export function currentClient(): GatewayClient {
  const client = useConnection.getState().client;
  if (!client) throw new NotConnectedError();
  return client;
}

/**
 * Runs a unary RPC against the current client. Rejects with a readable `Error`.
 *
 *   await call((c) => c["threads.send"]({ threadId, text }))
 */
export async function call<A, E>(f: (client: GatewayClient) => Effect.Effect<A, E>): Promise<A> {
  const client = currentClient();
  const exit = await Effect.runPromiseExit(f(client));
  if (Exit.isSuccess(exit)) return exit.value;
  // The connection went while waiting. What was asked may well have been done.
  if (Cause.hasInterruptsOnly(exit.cause))
    throw new Error(
      "The connection dropped before the gateway answered, so this may have gone through.",
    );
  throw new Error(describeError(Cause.squash(exit.cause)));
}

export interface StreamHandlers<A> {
  readonly onItem: (item: A) => void;
  /** Called when the stream fails (not when it is interrupted by `cancel`). */
  readonly onError?: (message: string) => void;
  /** Called when the server ends the stream normally. */
  readonly onEnd?: () => void;
}

/** Runs a streaming RPC in its own fiber. Returns a cancel function (interrupts the fiber). */
export function runStream<A, E>(
  stream: Stream.Stream<A, E>,
  handlers: StreamHandlers<A>,
): () => void {
  let cancelled = false;
  const fiber = Effect.runFork(
    Stream.runForEach(stream, (item) =>
      Effect.sync(() => {
        if (!cancelled) handlers.onItem(item);
      }),
    ),
  );
  fiber.addObserver((exit) => {
    if (cancelled) return;
    if (Exit.isSuccess(exit)) handlers.onEnd?.();
    else if (!Cause.hasInterruptsOnly(exit.cause))
      handlers.onError?.(describeError(Cause.squash(exit.cause)));
  });
  return () => {
    if (cancelled) return;
    cancelled = true;
    Effect.runFork(Fiber.interrupt(fiber));
  };
}
