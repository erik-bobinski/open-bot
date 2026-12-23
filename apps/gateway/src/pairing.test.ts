import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { describe, expect, it } from "vite-plus/test";

import { tempDir } from "./chatWorld.testkit.ts";
import { GatewayConfig } from "./config.ts";
import * as Pairing from "./pairing.ts";
import * as Store from "./store.ts";

const withPairing = <A, E>(program: Effect.Effect<A, E, Pairing.Pairing>): Promise<A> => {
  const dataDir = tempDir();
  const config = Layer.succeed(GatewayConfig, {
    host: "127.0.0.1",
    port: 0,
    dataDir,
    dbPath: `${dataDir}/gateway.sqlite`,
    token: Redacted.make("owner"),
    webDistDir: null,
    defaultCwd: dataDir,
    allowedOrigins: [],
  });
  const layer = Pairing.layer.pipe(Layer.provide(Store.layer), Layer.provide(config));
  return Effect.runPromise(program.pipe(Effect.provide(layer)));
};

const pair = Effect.gen(function* () {
  const pairing = yield* Pairing.Pairing;
  const { requestId, secret, code } = yield* pairing.request("Phone", "home");
  const device = yield* pairing.approve(code);
  const answer = yield* pairing.status(requestId, secret);
  return { id: device!.id, token: answer.status === "approved" ? answer.token : "" };
});

describe("removing a device", () => {
  it("ends what it has open, and nobody else's", () =>
    withPairing(
      Effect.gen(function* () {
        const pairing = yield* Pairing.Pairing;
        const [lost, kept] = [yield* pair, yield* pair];
        const connect = (token: string) =>
          pairing
            .untilRevoked(token, Effect.never)
            .pipe(Effect.forkChild({ startImmediately: true }));
        const chats = yield* connect(lost.token);
        const video = yield* connect(lost.token);
        const others = [yield* connect(kept.token), yield* connect("owner")];

        yield* pairing.revoke(lost.id);
        expect(yield* Fiber.join(chats)).toBe(null);
        expect(yield* Fiber.join(video)).toBe(null);
        expect(others.map((fiber) => fiber.pollUnsafe())).toEqual([undefined, undefined]);
        expect(yield* pairing.isAuthorized(lost.token)).toBe(false);
        expect(yield* pairing.isAuthorized(kept.token)).toBe(true);
        yield* Fiber.interruptAll(others);
      }),
    ));

  it("leaves a connection's own end as it is", () =>
    withPairing(
      Effect.gen(function* () {
        const pairing = yield* Pairing.Pairing;
        const { token } = yield* pair;
        expect(yield* pairing.untilRevoked(token, Effect.succeed("bye"))).toBe("bye");
        const failed = yield* Effect.exit(pairing.untilRevoked(token, Effect.fail("dropped")));
        expect(Exit.isFailure(failed)).toBe(true);
      }),
    ));
});
