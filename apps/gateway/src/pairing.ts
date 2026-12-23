import * as NodeCrypto from "node:crypto";

import type { PairedDevice } from "@open-bot/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { GatewayConfig } from "./config.ts";
import { Store } from "./store.ts";

/**
 * Device pairing, so a new client never needs the owner token copied onto it:
 *   1. client: POST /api/pair/request {name}  → {requestId, secret, code}   (shows `code`)
 *   2. owner (on the gateway host): `open-bot-gateway pair approve <code>`  (or any paired client)
 *   3. client: GET /api/pair/status?requestId&secret → {status:"approved", token}
 * Each device gets its own revocable token; only its SHA-256 is stored.
 */
export interface PairingRequestView {
  readonly code: string;
  readonly name: string;
  readonly from: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

type RequestStatus =
  | { readonly status: "pending" }
  | { readonly status: "approved"; readonly token: string }
  | { readonly status: "denied" }
  | { readonly status: "expired" };

export interface PairingShape {
  readonly isAuthorized: (token: string | null) => Effect.Effect<boolean>;
  readonly request: (
    name: string,
    from: string,
  ) => Effect.Effect<{ requestId: string; secret: string; code: string; expiresAt: number }>;
  readonly status: (requestId: string, secret: string) => Effect.Effect<RequestStatus>;
  readonly pending: Effect.Effect<ReadonlyArray<PairingRequestView>>;
  readonly approve: (code: string) => Effect.Effect<PairedDevice | null>;
  readonly deny: (code: string) => Effect.Effect<boolean>;
  readonly devices: Effect.Effect<ReadonlyArray<PairedDevice>>;
  /** Removes a device. What it has open ends right away (`untilRevoked`). */
  readonly revoke: (deviceId: string) => Effect.Effect<void>;
  /**
   * Runs a connection for as long as its token is good, and answers null once its device is removed.
   * A token is otherwise only looked at when connecting, and connections stay up for days.
   */
  readonly untilRevoked: <A, E, R>(
    token: string | null,
    connection: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A | null, E, R>;
}

export class Pairing extends Context.Service<Pairing, PairingShape>()("open-bot/Pairing") {}

const TTL_MS = 10 * 60_000;
// No 0/O/1/I/L: codes are read aloud and typed.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const newCode = () =>
  Array.from(NodeCrypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join("");
export const normalizeCode = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, "");
const sha256 = (s: string) => NodeCrypto.createHash("sha256").update(s).digest("hex");

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && NodeCrypto.timingSafeEqual(x, y);
};

interface PendingRequest {
  readonly requestId: string;
  readonly secretHash: string;
  readonly code: string;
  readonly name: string;
  readonly from: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  result: RequestStatus;
  /** When it was approved or denied. */
  settledAt?: number;
  /** For an approved request: the device token's hash, to drop the request once it's used. */
  tokenHash?: string;
}

/**
 * How long an approved token stays collectable. Approving usually means switching to another app
 * or machine, and a phone may suspend or kill the requesting app meanwhile; it asks again on its
 * next launch. Only the holder of the request's secret can collect it, and it's dropped as soon as
 * the device first connects with it.
 */
const COLLECT_MS = 10 * 60_000;

export const make = Effect.gen(function* () {
  const config = yield* GatewayConfig;
  const store = yield* Store;
  const ownerToken = Redacted.value(config.token);
  const requests = new Map<string, PendingRequest>();
  /** The open connections' ends, by their token's hash. */
  const open = new Map<string, Set<Deferred.Deferred<null>>>();

  const prune = () => {
    const now = Date.now();
    for (const [id, r] of requests) {
      // keep settled requests a while so the client can still collect its answer
      const keepUntil = Math.max(r.expiresAt + 60_000, (r.settledAt ?? 0) + COLLECT_MS);
      if (now > keepUntil) requests.delete(id);
      else if (now > r.expiresAt && r.result.status === "pending") r.result = { status: "expired" };
    }
  };

  const findByCode = (code: string) => {
    prune();
    const wanted = normalizeCode(code);
    return [...requests.values()].find((r) => r.code === wanted && r.result.status === "pending");
  };

  return Pairing.of({
    isAuthorized: (token) =>
      Effect.gen(function* () {
        if (!token) return false;
        if (safeEqual(ownerToken, token)) return true;
        const hash = sha256(token);
        const known = yield* store.touchDeviceByTokenHash(hash);
        if (known) for (const [id, r] of requests) if (r.tokenHash === hash) requests.delete(id);
        return known;
      }),

    request: (name, from) =>
      Effect.sync(() => {
        prune();
        const requestId = NodeCrypto.randomUUID();
        const secret = NodeCrypto.randomBytes(24).toString("base64url");
        let code = newCode();
        while (findByCode(code)) code = newCode();
        const createdAt = Date.now();
        const expiresAt = createdAt + TTL_MS;
        requests.set(requestId, {
          requestId,
          secretHash: sha256(secret),
          code,
          name: name.trim().slice(0, 80) || "Unnamed device",
          from,
          createdAt,
          expiresAt,
          result: { status: "pending" },
        });
        return { requestId, secret, code, expiresAt };
      }),

    status: (requestId, secret) =>
      Effect.sync((): RequestStatus => {
        prune();
        const r = requests.get(requestId);
        if (!r || !safeEqual(r.secretHash, sha256(secret))) return { status: "expired" };
        return r.result;
      }),

    pending: Effect.sync(() => {
      prune();
      return [...requests.values()]
        .filter((r) => r.result.status === "pending")
        .map(({ code, name, from, createdAt, expiresAt }) => ({
          code,
          name,
          from,
          createdAt,
          expiresAt,
        }));
    }),

    approve: (code) =>
      Effect.gen(function* () {
        const r = findByCode(code);
        if (!r) return null;
        const token = NodeCrypto.randomBytes(24).toString("base64url");
        const device = yield* store.createDevice(r.name, sha256(token));
        r.result = { status: "approved", token };
        r.settledAt = Date.now();
        r.tokenHash = sha256(token);
        return device;
      }),

    deny: (code) =>
      Effect.sync(() => {
        const r = findByCode(code);
        if (!r) return false;
        r.result = { status: "denied" };
        r.settledAt = Date.now();
        return true;
      }),

    devices: store.listDevices,
    revoke: (deviceId) =>
      Effect.gen(function* () {
        const hash = yield* store.deleteDevice(deviceId);
        for (const end of open.get(hash ?? "") ?? []) yield* Deferred.succeed(end, null);
      }),
    untilRevoked: (token, connection) =>
      Effect.gen(function* () {
        const hash = sha256(token ?? "");
        const end = yield* Deferred.make<null>();
        const ends = open.get(hash) ?? new Set();
        open.set(hash, ends.add(end));
        return yield* Effect.raceFirst(connection, Deferred.await(end)).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              ends.delete(end);
              if (!ends.size) open.delete(hash);
            }),
          ),
        );
      }),
  });
});

export const layer = Layer.effect(Pairing, make);
