import { GatewayRpcs, type ServerInfo } from "@open-bot/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

import { describeError } from "./errors.ts";

const makeClient = RpcClient.make(GatewayRpcs);

/** The typed client: `client["threads.send"]({ threadId, text })`, streams return `Stream`. */
export type GatewayClient = Effect.Success<typeof makeClient>;

export class SessionError extends Error {
  /** False when the socket never opened (bad URL, auth / version rejected, host down). */
  readonly opened: boolean;
  constructor(message: string, opened: boolean) {
    super(message);
    this.opened = opened;
  }
}

/**
 * One WebSocket session. Mirrors T3 Code's `RpcSessionFactory.connect`: the protocol never
 * reopens its socket (`retryPolicy: recurs(0)`), so a drop ends the session and the caller
 * (see `gateway.ts`) reconnects with backoff and a fresh client.
 *
 * Resolves `onReady` once the socket is open and `server.getInfo` answered, then waits until the
 * socket drops and fails with a `SessionError`. Interrupting the fiber closes the socket.
 */
export const runSession = (
  url: string,
  onReady: (client: GatewayClient, info: ServerInfo) => void,
): Effect.Effect<never, SessionError> =>
  Effect.scoped(
    Effect.gen(function* () {
      const connected = yield* Deferred.make<void>();
      const disconnected = yield* Deferred.make<void>();
      const hooks = RpcClient.ConnectionHooks.of({
        onConnect: Deferred.succeed(connected, undefined).pipe(Effect.asVoid),
        onDisconnect: Deferred.succeed(disconnected, undefined).pipe(Effect.asVoid),
      });

      const protocolLayer = RpcClient.layerProtocolSocket({
        pingInterval: "5 seconds",
        pingTimeout: "9 seconds",
        retryTransientErrors: false,
        retryPolicy: Schedule.recurs(0),
      }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Socket.layerWebSocket(url, { openTimeout: "10 seconds" }),
            RpcSerialization.layerJson,
            Layer.succeed(RpcClient.ConnectionHooks, hooks),
          ),
        ),
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
      );

      const context = yield* Layer.build(protocolLayer);
      const client = yield* makeClient.pipe(Effect.provide(context));

      const opened = yield* Effect.raceFirst(
        Deferred.await(connected).pipe(Effect.as(true)),
        Deferred.await(disconnected).pipe(Effect.as(false)),
      );
      if (!opened) {
        return yield* Effect.fail(
          new SessionError(
            "Could not open a WebSocket to the gateway. Check the URL, the token, and that the gateway is running.",
            false,
          ),
        );
      }

      const info = yield* client["server.getInfo"]().pipe(
        Effect.timeout("10 seconds"),
        Effect.mapError((error) => new SessionError(describeError(error), true)),
      );
      yield* Effect.sync(() => onReady(client, info));

      yield* Deferred.await(disconnected);
      return yield* Effect.fail(new SessionError("Connection to the gateway was lost.", true));
    }),
  );
