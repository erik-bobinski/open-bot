import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { describe, expect, it } from "vite-plus/test";

import { GatewayConfig } from "./config.ts";
import {
  type ApnsCredentials,
  type ApnsResponse,
  apnsPayload,
  deliver,
  loadCredentials,
  make,
  plainText,
  providerToken,
  Push,
  type PushMessage,
} from "./push.ts";
import * as Store from "./store.ts";

const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const credentials: ApnsCredentials = {
  keyId: "ABC123DEFG",
  teamId: "TEAM123456",
  topic: "dev.openbot.mobile",
  key: privateKey,
};
const message: PushMessage = {
  botId: "bot-1",
  threadId: "thread-1",
  title: "Personal",
  subtitle: "Cron · Release watch",
  body: "Example 2.0 released.",
  collapseId: "thread-1:42",
};
const TOKEN = "a".repeat(64);

/** A fake APNs answering from a script, recording each request. */
const fakeApns = (answers: Array<ApnsResponse>) => {
  const calls: Array<{ host: string; path: string; headers: Record<string, string> }> = [];
  const transport = async (host: string, path: string, headers: Record<string, string>) => {
    calls.push({ host, path, headers });
    return answers.shift() ?? { status: 500, reason: "InternalServerError" };
  };
  return { transport, calls };
};

describe("push", () => {
  it("leaves out phones that muted the bot, until they unmute it", async () => {
    const dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-push-"));
    NodeFS.mkdirSync(NodePath.join(dataDir, "apns"));
    const pem = privateKey.export({ type: "pkcs8", format: "pem" });
    NodeFS.writeFileSync(NodePath.join(dataDir, "apns/AuthKey.p8"), pem);
    NodeFS.writeFileSync(
      NodePath.join(dataDir, "apns/config.json"),
      JSON.stringify({ keyId: credentials.keyId, teamId: credentials.teamId }),
    );
    const config = Layer.succeed(GatewayConfig, {
      host: "127.0.0.1",
      port: 0,
      dataDir,
      dbPath: NodePath.join(dataDir, "gateway.sqlite"),
      token: Redacted.make("t"),
      webDistDir: null,
      defaultCwd: dataDir,
      allowedOrigins: [],
    });
    const sent: string[] = [];
    const push = Layer.effect(
      Push,
      make(async (_host, path) => {
        sent.push(path.at(-1)!);
        return { status: 200, reason: null };
      }),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* Store.Store;
        const register = (name: string, muted: string[]) =>
          store.setDevicePushToken(name, {
            token: name.repeat(64),
            environment: "production",
            muted,
          });
        for (const name of ["a", "b"]) yield* store.createDevice(name, name);
        yield* register("a", ["another-bot"]);
        yield* register("b", ["bot-1"]);
        const { notify } = yield* Push;
        yield* notify(message);
        expect(sent.splice(0)).toEqual(["a"]);
        yield* register("b", []);
        yield* notify(message);
        expect(sent).toEqual(["a", "b"]);
      }).pipe(
        Effect.provide(push.pipe(Layer.provideMerge(Store.layer), Layer.provide(config))),
        Effect.scoped,
      ),
    );
    NodeFS.rmSync(dataDir, { recursive: true, force: true });
  });

  it("signs an ES256 provider token APNs can verify", () => {
    const jwt = providerToken(credentials, 1_800_000_000);
    const [header, claims, signature] = jwt.split(".");
    expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({
      alg: "ES256",
      kid: "ABC123DEFG",
    });
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toEqual({
      iss: "TEAM123456",
      iat: 1_800_000_000,
    });
    const ok = NodeCrypto.verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature!, "base64url"),
    );
    expect(ok).toBe(true);
  });

  it("puts the thread id where expo-notifications reads a remote notification's data", () => {
    const payload = JSON.parse(apnsPayload(message));
    expect(payload.body).toEqual({ threadId: "thread-1" });
    expect(payload.aps.alert).toEqual({
      title: "Personal",
      subtitle: "Cron · Release watch",
      body: "Example 2.0 released.",
    });
    expect(payload.aps["thread-id"]).toBe("thread-1");
    expect(Buffer.byteLength(apnsPayload({ ...message, body: "x".repeat(240) }))).toBeLessThan(
      4096,
    );
  });

  it("turns a Markdown reply into short lock-screen text", () => {
    expect(
      plainText(
        "**Example 2.0** is out ([release](https://example.com/r), 2026-12-02)\n\n- faster start",
      ),
    ).toBe("Example 2.0 is out (release, 2026-12-02) faster start");
    expect(plainText("x".repeat(500)).length).toBe(240);
  });

  it("sends with the headers APNs requires", async () => {
    const apns = fakeApns([{ status: 200, reason: null }]);
    const outcome = await deliver(
      apns.transport,
      credentials,
      () => "jwt",
      () => {},
      { token: TOKEN, environment: "production" },
      message,
      1_800_000_000_000,
    );
    expect(outcome).toEqual({ kind: "sent", environment: "production" });
    expect(apns.calls[0]).toMatchObject({
      host: "https://api.push.apple.com",
      path: `/3/device/${TOKEN}`,
      headers: {
        authorization: "bearer jwt",
        "apns-topic": "dev.openbot.mobile",
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-collapse-id": "thread-1:42",
        "apns-expiration": String(1_800_000_000 + 86_400),
      },
    });
  });

  it("finds a development build's token in the sandbox", async () => {
    const apns = fakeApns([
      { status: 400, reason: "BadDeviceToken" },
      { status: 200, reason: null },
    ]);
    const outcome = await deliver(
      apns.transport,
      credentials,
      () => "jwt",
      () => {},
      { token: TOKEN, environment: null },
      message,
    );
    expect(outcome).toEqual({ kind: "sent", environment: "sandbox" });
    expect(apns.calls.map((c) => c.host)).toEqual([
      "https://api.push.apple.com",
      "https://api.sandbox.push.apple.com",
    ]);
  });

  it("reports a token as dead when the app is gone, or neither environment knows it", async () => {
    const gone = fakeApns([{ status: 410, reason: "Unregistered" }]);
    expect(
      await deliver(
        gone.transport,
        credentials,
        () => "j",
        () => {},
        { token: TOKEN, environment: "production" },
        message,
      ),
    ).toEqual({ kind: "dead" });
    const unknown = fakeApns([
      { status: 400, reason: "BadDeviceToken" },
      { status: 400, reason: "BadDeviceToken" },
    ]);
    expect(
      await deliver(
        unknown.transport,
        credentials,
        () => "j",
        () => {},
        { token: TOKEN, environment: null },
        message,
      ),
    ).toEqual({ kind: "dead" });
  });

  it("keeps a token through a temporary failure", async () => {
    const apns = fakeApns([{ status: 429, reason: "TooManyRequests" }]);
    expect(
      await deliver(
        apns.transport,
        credentials,
        () => "j",
        () => {},
        { token: TOKEN, environment: "production" },
        message,
      ),
    ).toEqual({ kind: "failed", detail: "APNs 429 TooManyRequests" });
  });

  it("renews an expired provider token once", async () => {
    let refreshed = 0;
    let n = 0;
    const apns = fakeApns([
      { status: 403, reason: "ExpiredProviderToken" },
      { status: 200, reason: null },
    ]);
    const outcome = await deliver(
      apns.transport,
      credentials,
      () => `jwt${n++}`,
      () => refreshed++,
      { token: TOKEN, environment: "production" },
      message,
    );
    expect(outcome.kind).toBe("sent");
    expect(refreshed).toBe(1);
    expect(apns.calls.map((c) => c.headers.authorization)).toEqual(["bearer jwt0", "bearer jwt1"]);
  });

  it("loads the key from the data dir, or says what's missing", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-apns-"));
    try {
      expect(loadCredentials(dir, {})).toMatchObject({
        missing: expect.stringContaining("AuthKey.p8"),
      });
      NodeFS.mkdirSync(NodePath.join(dir, "apns"));
      NodeFS.writeFileSync(
        NodePath.join(dir, "apns", "AuthKey.p8"),
        privateKey.export({ type: "pkcs8", format: "pem" }),
      );
      expect(loadCredentials(dir, {})).toMatchObject({
        missing: expect.stringContaining("key id"),
      });
      NodeFS.writeFileSync(
        NodePath.join(dir, "apns", "config.json"),
        JSON.stringify({ keyId: "K", teamId: "T" }),
      );
      expect(loadCredentials(dir, {})).toMatchObject({
        keyId: "K",
        teamId: "T",
        topic: "dev.openbot.mobile",
      });
      expect(loadCredentials(dir, { OPEN_BOT_APNS_TEAM_ID: "T2" })).toMatchObject({ teamId: "T2" });
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});
