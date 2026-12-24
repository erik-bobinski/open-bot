import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { GatewayRpcs, OLDEST_PROTOCOL, PROTOCOL_VERSION } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpStaticServer from "effect/http/HttpStaticServer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";

import { AppUpdateRoutes } from "./appUpdates.ts";
import * as Attachments from "./attachments.ts";
import * as Computer from "./computer.ts";
import { type GatewayFlags, GatewayConfig } from "./config.ts";
import * as Config from "./config.ts";
import { MINE, refusal } from "./desktopLocks.ts";
import * as Desktops from "./desktops/desktops.ts";
import * as Orchestrator from "./orchestrator.ts";
import * as Pairing from "./pairing.ts";
import * as ProviderRegistry from "./providers/registry.ts";
import * as Push from "./push.ts";
import { DesktopFeedRoutes } from "./releases/updates.ts";
import * as RpcHandlers from "./rpcHandlers.ts";
import { ScreenStreamRoute } from "./screenStream.ts";
import { SiteIconRoute } from "./siteIcons.ts";
import * as Store from "./store.ts";
import * as Terminals from "./terminal.ts";
import * as Vault from "./vault.ts";
import { BUILD } from "./version.ts";

const json = (body: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status }).pipe(
    // Pairing/auth endpoints are called cross-origin by the desktop app (openbot://).
    HttpServerResponse.setHeader("access-control-allow-origin", "*"),
  );

const queryOf = (request: HttpServerRequest.HttpServerRequest) =>
  new URL(request.url, "http://gateway.local").searchParams;

const bearer = (request: HttpServerRequest.HttpServerRequest) =>
  request.headers.authorization?.replace(/^Bearer\s+/i, "") ?? null;

/** Request bodies are sent as text/plain JSON so browsers skip the CORS preflight. */
const bodyOf = (request: HttpServerRequest.HttpServerRequest) =>
  request.text.pipe(
    Effect.map((text): Record<string, unknown> => {
      try {
        const v = JSON.parse(text);
        return v && typeof v === "object" ? v : {};
      } catch {
        return {};
      }
    }),
    Effect.orElseSucceed((): Record<string, unknown> => ({})),
  );

const protocolOk = (params: URLSearchParams) => {
  const app = Number(params.get("v") ?? PROTOCOL_VERSION);
  return app >= OLDEST_PROTOCOL && app <= PROTOCOL_VERSION;
};

/**
 * Every websocket upgrade must carry a valid token (the owner token or a paired device's;
 * `?token=` because browsers can't set headers on WebSocket) and a compatible protocol version. Both
 * sockets, this one and the screen's video, close when their device is removed.
 */
const AuthMiddleware = HttpRouter.middleware(
  (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const params = queryOf(request);
      const { pathname } = new URL(request.url, "http://gateway.local");
      const pairing = yield* Pairing.Pairing;
      const connection = pairing
        .untilRevoked(params.get("token"), httpEffect)
        .pipe(Effect.map((response) => response ?? json({ error: "unauthorized" }, 401)));
      if (pathname === "/stream/screen") return yield* connection; // checks the token itself
      if (pathname !== "/ws") return yield* httpEffect;
      if (!(yield* pairing.isAuthorized(params.get("token"))))
        return HttpServerResponse.jsonUnsafe({ error: "unauthorized" }, { status: 401 });
      if (!protocolOk(params))
        return HttpServerResponse.jsonUnsafe(
          { error: "protocol_mismatch", protocolVersion: PROTOCOL_VERSION },
          { status: 426 },
        );
      return yield* connection;
    }),
  { global: true },
);

const HealthRoute = HttpRouter.add(
  "GET",
  "/health",
  HttpServerResponse.jsonUnsafe({
    ok: true,
    name: "open-bot",
    version: BUILD.version,
    protocolVersion: PROTOCOL_VERSION,
  }),
);

/**
 * `GET /api/updates/busy` (owner token) → the names of the bots a restart would cut off, which an
 * update waits for (releases/move.ts): mid-turn, waiting for an answer, or with someone at their
 * desktop. With `?hold=1`, when there are none, nothing new starts either: the restart comes now.
 */
const BusyRoute = HttpRouter.add(
  "GET",
  "/api/updates/busy",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
    const store = yield* Store.Store;
    const desktops = yield* Desktops.Desktops;
    const orchestrator = yield* Orchestrator.Orchestrator;
    const hold = queryOf(request).get("hold") === "1";
    // First, then look: the other way round something could start in between.
    if (hold) yield* orchestrator.pause;
    const threads = yield* store.listAllThreads;
    const busy = new Set([
      ...(yield* orchestrator.atWork),
      ...threads
        .filter((t) => t.status === "running" || t.status === "waiting")
        .map((t) => t.botId),
      ...desktops.inUse(),
    ]);
    if (hold && busy.size) yield* orchestrator.resume;
    const bots = yield* store.listBots;
    return json({ busy: bots.filter((b) => busy.has(b.id)).map((b) => b.name) });
  }),
);

/**
 * `GET /api/auth?token=…&v=…` → 200 ok / 401 bad token / 426 protocol mismatch. Browsers can't
 * read a failed WebSocket upgrade's status, so clients call this to explain a failed connect.
 */
const AuthProbeRoute = HttpRouter.add(
  "GET",
  "/api/auth",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const params = queryOf(request);
    const pairing = yield* Pairing.Pairing;
    if (!(yield* pairing.isAuthorized(params.get("token"))))
      return json({ ok: false, error: "unauthorized" }, 401);
    if (!protocolOk(params))
      return json(
        { ok: false, error: "protocol_mismatch", protocolVersion: PROTOCOL_VERSION },
        426,
      );
    return json({ ok: true, protocolVersion: PROTOCOL_VERSION });
  }),
);

/** Device pairing (see pairing.ts). Request/status are open; admin calls need the owner token. */
const PairingRoutes = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    "/api/pair/request",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const body = yield* bodyOf(request);
      const pairing = yield* Pairing.Pairing;
      const from =
        request.headers["tailscale-user-login"] ??
        request.headers["x-forwarded-for"] ??
        request.remoteAddress.pipe((o) => (o._tag === "Some" ? o.value : "unknown"));
      const created = yield* pairing.request(String(body.name ?? ""), String(from));
      yield* Effect.logInfo(
        `pairing requested by "${String(body.name ?? "")}" from ${from}: code ${created.code}`,
      );
      return json(created);
    }),
  ),
  HttpRouter.add(
    "GET",
    "/api/pair/status",
    Effect.gen(function* () {
      const params = queryOf(yield* HttpServerRequest.HttpServerRequest);
      const pairing = yield* Pairing.Pairing;
      return json(yield* pairing.status(params.get("requestId") ?? "", params.get("secret") ?? ""));
    }),
  ),
  HttpRouter.add(
    "GET",
    "/api/pair/pending",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
      const pairing = yield* Pairing.Pairing;
      return json(yield* pairing.pending);
    }),
  ),
  HttpRouter.add(
    "POST",
    "/api/pair/approve",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
      const body = yield* bodyOf(request);
      const pairing = yield* Pairing.Pairing;
      const device = yield* pairing.approve(String(body.code ?? ""));
      return device ? json(device) : json({ error: "no pending request with that code" }, 404);
    }),
  ),
  HttpRouter.add(
    "POST",
    "/api/pair/deny",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
      const body = yield* bodyOf(request);
      const pairing = yield* Pairing.Pairing;
      return (yield* pairing.deny(String(body.code ?? "")))
        ? json({ ok: true })
        : json({ error: "no pending request with that code" }, 404);
    }),
  ),
);

/**
 * `POST /api/push/register` (Bearer: this device's own token) with `{ token, environment?, muted? }`
 * to receive remote notifications on the phone, but not of the bots in `muted`, or `{ token: null }` to stop (notifications turned
 * off). Only paired devices can register: the token is stored on the device, so revoking the
 * device ends it. `GET` reports whether this gateway can send them at all.
 */
const PushRoutes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/api/push/status",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const pairing = yield* Pairing.Pairing;
      if (!(yield* pairing.isAuthorized(bearer(request))))
        return json({ error: "unauthorized" }, 401);
      const push = yield* Push.Push;
      return json(push.status);
    }),
  ),
  HttpRouter.add(
    "POST",
    "/api/push/register",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const deviceToken = bearer(request);
      const pairing = yield* Pairing.Pairing;
      if (!(yield* pairing.isAuthorized(deviceToken))) return json({ error: "unauthorized" }, 401);
      const body = yield* bodyOf(request);
      const token = body.token;
      if (token !== null && (typeof token !== "string" || !/^[0-9a-fA-F]{32,200}$/.test(token)))
        return json({ error: "token must be an APNs device token (hex) or null" }, 400);
      const environment =
        body.environment === "production" || body.environment === "sandbox"
          ? body.environment
          : null;
      // Apps from before muting a bot leave it out.
      const muted = Array.isArray(body.muted)
        ? body.muted.filter((id): id is string => typeof id === "string").slice(0, 1000)
        : [];
      const store = yield* Store.Store;
      const saved = yield* store.setDevicePushToken(
        NodeCrypto.createHash("sha256").update(deviceToken!).digest("hex"),
        token === null ? null : { token: token.toLowerCase(), environment, muted },
      );
      if (!saved)
        return json(
          { error: "only paired devices can receive notifications; pair this device first" },
          409,
        );
      const push = yield* Push.Push;
      return json({ ok: true, ...push.status });
    }),
  ),
);

/**
 * `POST /api/secrets/request`: a bot's request_secret tool (the MCP helper, which runs on this
 * host and holds the owner token) asks for a secret; answered when the user fills in the card.
 */
const SecretRoute = HttpRouter.add(
  "POST",
  "/api/secrets/request",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
    const body = yield* bodyOf(request);
    const orchestrator = yield* Orchestrator.Orchestrator;
    const fields = Array.isArray(body.fields)
      ? (body.fields as Array<Record<string, unknown>>)
          .map((f) => ({ name: String(f.name ?? ""), label: String(f.label ?? f.name ?? "") }))
          .filter((f) => f.name)
          .slice(0, 8)
      : [];
    return yield* orchestrator
      .requestSecret(String(body.botId ?? ""), chatOf(body), {
        label: String(body.label ?? "a secret").slice(0, 120),
        reason: String(body.reason ?? "").slice(0, 500),
        fields,
      })
      .pipe(
        Effect.map((outcome) => json(outcome)),
        Effect.catch((e) => Effect.succeed(json({ error: e.message }, 400))),
      );
  }),
);

/**
 * `POST /api/desktops/call`: a bot's computer tools (the MCP helper on this host, holding the owner
 * token) act on the bot's own desktop, which the gateway keeps running. Body: `{ botId, op, arg }`.
 */
const DesktopCallRoute = HttpRouter.add(
  "POST",
  "/api/desktops/call",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
    const body = yield* bodyOf(request);
    const desktops = yield* Desktops.Desktops;
    const arg = body.arg as any;
    const botId = String(body.botId ?? "");
    // Acting (not looking) waits while the user has taken control of this bot's desktop.
    if (body.op === "input" || body.op === "launch" || body.op === "focusWindow") {
      const why = refusal(botId, botId, (id) => id);
      if (why) return json({ error: why }, 409);
    }
    return yield* Effect.gen(function* () {
      const c = yield* desktops.computerFor(botId);
      switch (body.op) {
        case "info":
          return json({ value: yield* c.info });
        case "capture":
          return json({ value: yield* c.capture(arg) });
        case "input":
          yield* c.input(arg);
          return json({ value: null });
        case "windows":
          return json({ value: yield* c.windows });
        case "focusWindow":
          yield* c.focusWindow(String(arg));
          return json({ value: null });
        case "launch":
          yield* c.launch(String(arg));
          return json({ value: null });
        default:
          return json({ error: `unknown op ${String(body.op)}` }, 400);
      }
    }).pipe(Effect.catch((e) => Effect.succeed(json({ error: e.message }, 400))));
  }),
);

/**
 * `POST /api/desktops/acquire`: a bot about to act on My desktop (the host's live one) asks first:
 * one bot at a time, and none while the user has taken control. Body: `{ botId }`.
 */
const DesktopAcquireRoute = HttpRouter.add(
  "POST",
  "/api/desktops/acquire",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
    const body = yield* bodyOf(request);
    const store = yield* Store.Store;
    const names = new Map((yield* store.listBots).map((b) => [b.id, b.name] as const));
    const why = refusal(String(body.botId ?? ""), MINE, (id) => names.get(id) ?? "another bot");
    return why ? json({ error: why }, 409) : json({ ok: true });
  }),
);

/**
 * `POST /api/crons`: a bot's cron tools (the MCP helper on this host, holding the owner token).
 * Body: `{ botId, op: "create" | "list" | "update" | "delete", args }`.
 */
const CronToolRoute = HttpRouter.add(
  "POST",
  "/api/crons",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
    const body = yield* bodyOf(request);
    const orchestrator = yield* Orchestrator.Orchestrator;
    return yield* orchestrator
      .cronTool(
        String(body.botId ?? ""),
        String(body.op ?? ""),
        (body.args ?? {}) as Record<string, unknown>,
      )
      .pipe(
        Effect.map((value) => json({ value })),
        Effect.catch((e) =>
          Effect.succeed(
            json(
              {
                error: e._tag === "NotFoundError" ? `No such ${e.entity}: ${e.id}.` : e.message,
              },
              400,
            ),
          ),
        ),
      );
  }),
);

/**
 * `POST /api/vault`: a bot's vault tools (the MCP helper on this host, holding the owner token).
 * Body: `{ botId, op: "list" | "use", name }`. Lists never include values; a use returns file
 * paths, after the user allows it unless the item says bots can use it without asking.
 */
const VaultToolRoute = HttpRouter.add(
  "POST",
  "/api/vault",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
    const body = yield* bodyOf(request);
    const botId = String(body.botId ?? "");
    const store = yield* Store.Store;
    if (!(yield* store.getBot(botId))) return json({ error: "No such bot." }, 404);
    const vault = yield* Vault.Vault;
    const orchestrator = yield* Orchestrator.Orchestrator;
    const reply = <A, E extends { readonly message: string }>(effect: Effect.Effect<A, E>) =>
      effect.pipe(
        Effect.map((value) => json({ value })),
        Effect.catch((e) => Effect.succeed(json({ error: e.message }, 400))),
      );
    switch (body.op) {
      case "list":
        return yield* reply(
          Effect.map(vault.list, (items) =>
            items.map(({ kind, name, url, username, autoUse }) => ({
              kind,
              name,
              url,
              username,
              autoUse,
            })),
          ),
        );
      case "use":
        return yield* reply(orchestrator.useVault(botId, chatOf(body), String(body.name ?? "")));
      default:
        return json({ error: `unknown op ${String(body.op)}` }, 400);
    }
  }),
);

/**
 * `POST /api/bots`: a bot's connected-bot tools (the MCP helper on this host, holding the owner
 * token). Body: `{ botId, op: "list" }` (the other bots, never their memory),
 * `{ botId, op: "create", args }` (a new bot), `{ botId, op: "react", emoji, words }` or
 * `{ botId, op: "ask", name, message }`, which answers when the asked bot's turn is over.
 */
const BotAskRoute = HttpRouter.add(
  "POST",
  "/api/bots",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
    const body = yield* bodyOf(request);
    const botId = String(body.botId ?? "");
    const orchestrator = yield* Orchestrator.Orchestrator;
    const reply = <A, E extends { readonly _tag: string; readonly message: string }>(
      effect: Effect.Effect<A, E>,
    ) =>
      effect.pipe(
        Effect.map((value) => json({ value })),
        Effect.catch((e) =>
          Effect.succeed(
            json({ error: e._tag === "NotFoundError" ? "No such bot." : e.message }, 400),
          ),
        ),
      );
    switch (body.op) {
      case "list":
        return yield* reply(orchestrator.listTeammates(botId));
      case "create":
        return yield* reply(
          orchestrator.createTeammate(
            botId,
            chatOf(body),
            (body.args ?? {}) as Record<string, unknown>,
          ),
        );
      case "react":
        return yield* reply(
          orchestrator.reactAs(
            botId,
            chatOf(body),
            String(body.emoji ?? ""),
            String(body.words ?? "").trim(),
          ),
        );
      case "ask":
        return yield* reply(
          orchestrator.askBot(
            botId,
            chatOf(body),
            String(body.name ?? ""),
            String(body.message ?? ""),
          ),
        );
      default:
        return json({ error: `unknown op ${String(body.op)}` }, 400);
    }
  }),
);

/**
 * `POST /api/groups`: a bot's group chat tools (the MCP helper on this host, holding the owner
 * token). Body: `{ botId, op: "list" | "create" | "update" | "post", args }`.
 */
const GroupToolRoute = HttpRouter.add(
  "POST",
  "/api/groups",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!(yield* isOwner(request))) return json({ error: "unauthorized" }, 401);
    const body = yield* bodyOf(request);
    const orchestrator = yield* Orchestrator.Orchestrator;
    return yield* orchestrator
      .groupTool(
        String(body.botId ?? ""),
        chatOf(body),
        String(body.op ?? ""),
        (body.args ?? {}) as Record<string, unknown>,
      )
      .pipe(
        Effect.map((value) => json({ value })),
        Effect.catch((e) =>
          Effect.succeed(
            json({ error: e._tag === "NotFoundError" ? "No such bot or group." : e.message }, 400),
          ),
        ),
      );
  }),
);

/** The chat a bot's tool runs in, as its command line says (absent from ones started before). */
const chatOf = (body: Record<string, unknown>): string | null =>
  typeof body.threadId === "string" && body.threadId ? body.threadId : null;

const isOwner = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const config = yield* GatewayConfig;
    const given = bearer(request);
    if (!given) return false;
    const a = Buffer.from(Redacted.value(config.token));
    const b = Buffer.from(given);
    return a.length === b.length && NodeCrypto.timingSafeEqual(a, b);
  });

const RpcRoute = RpcServer.layerHttp({
  group: GatewayRpcs,
  path: "/ws",
  protocol: "websocket",
}).pipe(Layer.provide(RpcHandlers.layer), Layer.provide(RpcSerialization.layerJson));

/**
 * `GET /attachments/:threadId/:id?token=…` — files users attached, for thumbnails/downloads.
 * Token in the query because <img src> can't send headers.
 */
const AttachmentRoute = HttpRouter.add(
  "GET",
  "/attachments/:threadId/:id",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const pairing = yield* Pairing.Pairing;
    if (!(yield* pairing.isAuthorized(queryOf(request).get("token"))))
      return HttpServerResponse.jsonUnsafe({ error: "unauthorized" }, { status: 401 });
    const { threadId = "", id = "" } = yield* HttpRouter.params;
    const store = yield* Attachments.Attachments;
    const found = yield* store.find(threadId, id);
    if (!found) return HttpServerResponse.jsonUnsafe({ error: "not found" }, { status: 404 });
    const inline = found.kind === "image" || found.mimeType === "application/pdf";
    return yield* HttpServerResponse.file(found.path, { contentType: found.mimeType }).pipe(
      Effect.map(
        HttpServerResponse.setHeaders({
          "cache-control": "private, max-age=31536000, immutable",
          "content-disposition": `${inline ? "inline" : "attachment"}; filename="${encodeURIComponent(found.name)}"`,
          "access-control-allow-origin": "*",
        }),
      ),
      Effect.orElseSucceed(() =>
        HttpServerResponse.jsonUnsafe({ error: "unreadable" }, { status: 500 }),
      ),
    );
  }),
);

/** Desktop app builds for other machines on the tailnet: `<dataDir>/downloads/*`. */
const DownloadRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* GatewayConfig;
    const root = NodePath.join(config.dataDir, "downloads");
    NodeFS.mkdirSync(root, { recursive: true });
    return HttpStaticServer.layer({ root, prefix: "/downloads", cacheControl: "no-cache" });
  }),
);

const StaticRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* GatewayConfig;
    if (!config.webDistDir) {
      return HttpRouter.add(
        "GET",
        "/",
        HttpServerResponse.text(
          "open-bot gateway is running. Build apps/web to serve the UI here.",
        ),
      );
    }
    return HttpStaticServer.layer({ root: config.webDistDir, spa: true, cacheControl: "no-cache" });
  }),
);

const ServicesLive = Layer.mergeAll(
  Orchestrator.layer,
  Computer.layer,
  Desktops.layer,
  Terminals.layer,
  Pairing.layer,
).pipe(
  Layer.provideMerge(ProviderRegistry.layer),
  Layer.provideMerge(Push.layer),
  Layer.provideMerge(Attachments.layer),
  Layer.provideMerge(Vault.layer),
  Layer.provideMerge(Store.layer),
);

export const layer = (flags: GatewayFlags) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* Config.make(flags);
      const ConfigLive = Layer.succeed(GatewayConfig, config);
      // Where this host's helpers (the bots' MCP servers) reach the gateway.
      process.env.OPEN_BOT_GATEWAY_URL = `http://127.0.0.1:${config.port}`;
      const App = Layer.mergeAll(
        RpcRoute,
        HealthRoute,
        BusyRoute,
        DesktopFeedRoutes,
        AuthProbeRoute,
        PairingRoutes,
        PushRoutes,
        SecretRoute,
        DesktopCallRoute,
        DesktopAcquireRoute,
        CronToolRoute,
        VaultToolRoute,
        BotAskRoute,
        GroupToolRoute,
        ScreenStreamRoute,
        AttachmentRoute,
        SiteIconRoute,
        DownloadRoutes,
        AppUpdateRoutes,
        StaticRoutes,
        AuthMiddleware,
      );
      return HttpRouter.serve(App).pipe(
        Layer.provide(ServicesLive),
        Layer.provide(
          NodeHttpServer.layer(() => NodeHttp.createServer(), {
            port: config.port,
            host: config.host,
          }),
        ),
        Layer.provide(ConfigLive),
        Layer.tap(() =>
          Effect.logInfo(
            `open-bot gateway on http://${config.host}:${config.port}  (data: ${config.dataDir}, ui: ${config.webDistDir ?? "not built"})`,
          ),
        ),
      );
    }),
  );
