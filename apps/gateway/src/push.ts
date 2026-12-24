import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp2 from "node:http2";
import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { GatewayConfig } from "./config.ts";
import { type PushEnvironment, type PushTarget, Store } from "./store.ts";

/**
 * Remote notifications for paired iPhones, sent straight to Apple (APNs) from the gateway, so a
 * cron's news reaches a locked phone or a closed app. No third-party push service sees them.
 *
 * Setup (once, see docs/push-notifications.md): an APNs auth key (.p8) from the Apple Developer
 * account that signs the app, saved as `<dataDir>/apns/AuthKey.p8` (0600), and its ids in
 * `<dataDir>/apns/config.json` — `{ "keyId": "…", "teamId": "…" }` — or the environment
 * (OPEN_BOT_APNS_KEY_FILE, OPEN_BOT_APNS_KEY_ID, OPEN_BOT_APNS_TEAM_ID, OPEN_BOT_APNS_TOPIC).
 * Without them, push stays off and everything else works as before.
 *
 * Phones register their APNs token over `POST /api/push/register` with their own device token, so
 * a token always belongs to a paired device; revoking the device drops it.
 */
export interface ApnsCredentials {
  readonly keyId: string;
  readonly teamId: string;
  /** The app's bundle id. */
  readonly topic: string;
  readonly key: NodeCrypto.KeyObject;
}

export interface PushMessage {
  readonly botId: string;
  readonly threadId: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly body: string;
  /**
   * Same id as the app's own banner for this moment (`<threadId>:<lastVisibleSeq>`), so a phone
   * that gets both shows one.
   */
  readonly collapseId: string;
}

export interface PushStatus {
  readonly configured: boolean;
  /** Why not, when it isn't. */
  readonly detail: string | null;
}

export interface PushShape {
  readonly status: PushStatus;
  /** Sends to every registered phone that hasn't muted the bot. Never fails; problems are logged. */
  readonly notify: (message: PushMessage) => Effect.Effect<void>;
}

export class Push extends Context.Service<Push, PushShape>()("open-bot/Push") {}

export const DEFAULT_TOPIC = "dev.openbot.mobile";
const HOSTS: Record<PushEnvironment, string> = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
};

/** Reads the APNs key and ids, or says what's missing. */
export function loadCredentials(
  dataDir: string,
  env: NodeJS.ProcessEnv = process.env,
): ApnsCredentials | { readonly missing: string } {
  const dir = NodePath.join(dataDir, "apns");
  let file: Record<string, unknown> = {};
  try {
    file = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "config.json"), "utf8"));
  } catch {
    // optional
  }
  const pick = (envName: string, key: string) => {
    const v = env[envName] ?? file[key];
    return typeof v === "string" && v.trim() ? v.trim() : null;
  };
  const keyId = pick("OPEN_BOT_APNS_KEY_ID", "keyId");
  const teamId = pick("OPEN_BOT_APNS_TEAM_ID", "teamId");
  const topic = pick("OPEN_BOT_APNS_TOPIC", "topic") ?? DEFAULT_TOPIC;
  const keyFile = pick("OPEN_BOT_APNS_KEY_FILE", "keyFile") ?? NodePath.join(dir, "AuthKey.p8");
  if (!NodeFS.existsSync(keyFile)) return { missing: `no APNs key at ${keyFile}` };
  if (!keyId || !teamId) return { missing: "the APNs key id and team id aren't set" };
  try {
    const key = NodeCrypto.createPrivateKey(NodeFS.readFileSync(keyFile, "utf8"));
    return { keyId, teamId, topic, key };
  } catch {
    return { missing: `${keyFile} isn't a valid APNs key (.p8)` };
  }
}

const b64url = (data: string | Buffer) => Buffer.from(data).toString("base64url");

/** The provider token APNs wants: an ES256 JWT, reused for up to 50 minutes. */
export function providerToken(credentials: ApnsCredentials, nowSeconds: number): string {
  const header = b64url(JSON.stringify({ alg: "ES256", kid: credentials.keyId }));
  const claims = b64url(JSON.stringify({ iss: credentials.teamId, iat: nowSeconds }));
  const signature = NodeCrypto.sign("sha256", Buffer.from(`${header}.${claims}`), {
    key: credentials.key,
    dsaEncoding: "ieee-p1363",
  });
  return `${header}.${claims}.${b64url(signature)}`;
}

/** Plain text for the lock screen: Markdown marks out, whitespace folded, short. */
export function plainText(markdown: string, max = 240): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-+*]\s+)/gm, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** The APNs JSON. `body` is where expo-notifications looks for a remote notification's data. */
export function apnsPayload(message: PushMessage): string {
  return JSON.stringify({
    aps: {
      alert: {
        title: message.title,
        ...(message.subtitle ? { subtitle: message.subtitle } : {}),
        body: message.body,
      },
      sound: "default",
      "thread-id": message.threadId,
    },
    body: { threadId: message.threadId },
  });
}

export interface ApnsResponse {
  readonly status: number;
  /** APNs' `reason` ("BadDeviceToken", "Unregistered", …) when it isn't 200. */
  readonly reason: string | null;
}

export type ApnsTransport = (
  host: string,
  path: string,
  headers: Record<string, string>,
  body: string,
) => Promise<ApnsResponse>;

/** HTTP/2 to APNs, one connection per host, reopened when it drops. */
export function http2Transport(): ApnsTransport & { close: () => void } {
  const sessions = new Map<string, NodeHttp2.ClientHttp2Session>();
  const sessionFor = (host: string) => {
    const open = sessions.get(host);
    if (open && !open.closed && !open.destroyed) return open;
    const session = NodeHttp2.connect(host);
    session.on("error", () => sessions.delete(host));
    session.on("goaway", () => sessions.delete(host));
    session.on("close", () => sessions.delete(host));
    sessions.set(host, session);
    return session;
  };
  const send: ApnsTransport = (host, path, headers, body) =>
    new Promise((resolve, reject) => {
      const request = sessionFor(host).request({ ":method": "POST", ":path": path, ...headers });
      let status = 0;
      let data = "";
      request.setEncoding("utf8");
      request.setTimeout(15_000, () => request.close(NodeHttp2.constants.NGHTTP2_CANCEL));
      request.on("response", (h) => (status = Number(h[":status"] ?? 0)));
      request.on("data", (chunk: string) => (data += chunk));
      request.on("error", reject);
      request.on("end", () => {
        let reason: string | null = null;
        try {
          reason = data ? (JSON.parse(data).reason ?? null) : null;
        } catch {
          // not JSON
        }
        if (status === 0) reject(new Error("APNs request was cancelled"));
        else resolve({ status, reason });
      });
      request.end(body);
    });
  return Object.assign(send, {
    close: () => {
      for (const s of sessions.values()) s.close();
      sessions.clear();
    },
  });
}

export type DeliveryOutcome =
  | { readonly kind: "sent"; readonly environment: PushEnvironment }
  | { readonly kind: "dead" }
  | { readonly kind: "failed"; readonly detail: string };

/**
 * One phone. A token whose environment isn't known yet is tried in production, then sandbox
 * (builds signed for development get sandbox tokens). A dead token (410, or rejected by both
 * environments) should be dropped.
 */
export async function deliver(
  transport: ApnsTransport,
  credentials: ApnsCredentials,
  jwt: () => string,
  refreshJwt: () => void,
  target: Pick<PushTarget, "token" | "environment">,
  message: PushMessage,
  now: number = Date.now(),
): Promise<DeliveryOutcome> {
  const order: ReadonlyArray<PushEnvironment> = target.environment
    ? [target.environment]
    : ["production", "sandbox"];
  const payload = apnsPayload(message);
  let badToken = 0;
  for (const environment of order) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await transport(
        HOSTS[environment],
        `/3/device/${target.token}`,
        {
          authorization: `bearer ${jwt()}`,
          "apns-topic": credentials.topic,
          "apns-push-type": "alert",
          "apns-priority": "10",
          // Still worth showing for a day if the phone is off; then it's stale news.
          "apns-expiration": String(Math.floor(now / 1000) + 86_400),
          "apns-collapse-id": message.collapseId.slice(0, 64),
          "content-type": "application/json",
        },
        payload,
      );
      if (response.status === 200) return { kind: "sent", environment };
      if (response.status === 410) return { kind: "dead" };
      if (response.status === 403 && response.reason === "ExpiredProviderToken" && attempt === 0) {
        refreshJwt();
        continue;
      }
      if (response.reason === "BadDeviceToken" || response.reason === "DeviceTokenNotForTopic") {
        badToken++;
        break; // maybe the other environment
      }
      return {
        kind: "failed",
        detail: `APNs ${response.status}${response.reason ? ` ${response.reason}` : ""}`,
      };
    }
  }
  return badToken === order.length && target.environment === null
    ? { kind: "dead" }
    : { kind: "failed", detail: "APNs rejected the device token" };
}

export const make = (transport: ApnsTransport = http2Transport()) =>
  Effect.gen(function* () {
    const config = yield* GatewayConfig;
    const store = yield* Store;
    const loaded = loadCredentials(config.dataDir);
    const credentials = "missing" in loaded ? null : loaded;
    if (credentials)
      yield* Effect.logInfo(`push: APNs ready (team ${credentials.teamId}, ${credentials.topic})`);
    else yield* Effect.logInfo(`push: off (${"missing" in loaded ? loaded.missing : ""})`);
    if ("close" in transport && typeof transport.close === "function") {
      const close = transport.close as () => void;
      yield* Effect.addFinalizer(() => Effect.sync(close));
    }

    let cached: { token: string; at: number } | null = null;
    const jwt = () => {
      const now = Date.now();
      if (!cached || now - cached.at > 50 * 60_000)
        cached = { token: providerToken(credentials!, Math.floor(now / 1000)), at: now };
      return cached.token;
    };

    const status: PushStatus = credentials
      ? { configured: true, detail: null }
      : { configured: false, detail: "missing" in loaded ? loaded.missing : null };

    return Push.of({
      status,
      notify: (message) =>
        Effect.gen(function* () {
          if (!credentials) return;
          const targets = yield* store.listPushTargets;
          for (const target of targets) {
            if (target.muted.includes(message.botId)) continue;
            const outcome = yield* Effect.tryPromise(() =>
              deliver(transport, credentials, jwt, () => (cached = null), target, message),
            ).pipe(
              Effect.catch((e) =>
                Effect.succeed<DeliveryOutcome>({ kind: "failed", detail: String(e.cause ?? e) }),
              ),
            );
            if (outcome.kind === "sent") {
              if (target.environment !== outcome.environment)
                yield* store.setPushEnvironment(target.token, outcome.environment);
            } else if (outcome.kind === "dead") {
              yield* store.dropPushToken(target.token);
              yield* Effect.logInfo(
                `push: ${target.deviceName}'s token is no longer valid; dropped`,
              );
            } else {
              yield* Effect.logWarning(`push to ${target.deviceName} failed: ${outcome.detail}`);
            }
          }
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("push failed", cause))),
    });
  });

export const layer = Layer.effect(Push, make());
