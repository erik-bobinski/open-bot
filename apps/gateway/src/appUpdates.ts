import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { GatewayConfig } from "./config.ts";
import { phoneUpdateFor, readState } from "./releases/layout.ts";
import { BUILD } from "./version.ts";

/**
 * Over-the-air updates for the mobile app, served by the gateway itself (the expo-updates
 * protocol, v1), so a phone running a release build picks up new JavaScript without a reinstall
 * and without any third-party update service.
 *
 * `apps/mobile/scripts/publish-update.ts` exports the app into
 * `<dataDir>/app-updates/<runtimeVersion>/<publishedAt>/` (metadata.json, expoConfig.json, the
 * bundles and assets, and the version it was made from). The app asks
 * `GET /api/app-updates/manifest` for the newest one for its runtime version and platform that
 * isn't newer than this gateway (releases/layout.ts); the manifest is signed with `<dataDir>/app-updates/keys/
 * private-key.pem`, whose certificate is built into the app, so it only ever runs code published
 * from this machine.
 *
 * Open like the pairing endpoints: the tailnet decides who can reach the gateway, the bundle holds
 * no secrets, and the signature decides what the app will run.
 */
export const updatesRoot = (dataDir: string) => NodePath.join(dataDir, "app-updates");
export const keysDir = (dataDir: string) => NodePath.join(updatesRoot(dataDir), "keys");

const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

interface ExportedFile {
  readonly path: string;
  readonly ext: string;
}

interface ExportMetadata {
  readonly fileMetadata: Record<
    string,
    { readonly bundle: string; readonly assets: ReadonlyArray<ExportedFile> } | undefined
  >;
}

export interface ManifestAsset {
  readonly hash: string;
  readonly key: string;
  readonly fileExtension: string;
  readonly contentType: string;
  readonly url: string;
}

export interface Manifest {
  readonly id: string;
  readonly createdAt: string;
  readonly runtimeVersion: string;
  readonly launchAsset: ManifestAsset;
  readonly assets: ReadonlyArray<ManifestAsset>;
  readonly metadata: Record<string, never>;
  readonly extra: { readonly expoClient?: unknown };
}

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  json: "application/json",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
};

const contentTypeFor = (ext: string) =>
  CONTENT_TYPES[ext.toLowerCase()] ?? "application/octet-stream";

/** The newest published update for a runtime version that a gateway on `running` goes with. */
export const latestUpdate = (
  dataDir: string,
  runtimeVersion: string,
  running: string,
): string | null =>
  SAFE_SEGMENT.test(runtimeVersion) ? phoneUpdateFor(dataDir, runtimeVersion, running) : null;

/** An update id is a UUID; derive a stable one from the export's metadata. */
const uuidFrom = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;

export const buildManifest = (args: {
  readonly dataDir: string;
  readonly runtimeVersion: string;
  readonly update: string;
  readonly platform: string;
  readonly baseUrl: string;
  /**
   * When the gateway last changed tracks. A phone only takes an update dated after the one it runs,
   * so from then on the other track's is a new one, from that moment, even when it was made earlier.
   */
  readonly movedAt?: number;
}): Manifest | null => {
  const dir = NodePath.join(updatesRoot(args.dataDir), args.runtimeVersion, args.update);
  const metadataText = NodeFS.readFileSync(NodePath.join(dir, "metadata.json"), "utf8");
  const metadata = JSON.parse(metadataText) as ExportMetadata;
  const files = metadata.fileMetadata[args.platform];
  if (!files) return null;
  let expoClient: unknown;
  try {
    expoClient = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "expoConfig.json"), "utf8"));
  } catch {
    expoClient = undefined;
  }
  const asset = (file: ExportedFile, launch: boolean): ManifestAsset => {
    const bytes = NodeFS.readFileSync(NodePath.join(dir, file.path));
    const contentType = launch ? "application/javascript" : contentTypeFor(file.ext);
    const query = new URLSearchParams({
      runtimeVersion: args.runtimeVersion,
      update: args.update,
      path: file.path,
      contentType,
    });
    return {
      hash: NodeCrypto.createHash("sha256").update(bytes).digest("base64url"),
      key: NodeCrypto.createHash("md5").update(bytes).digest("hex"),
      fileExtension: launch ? ".bundle" : `.${file.ext}`,
      contentType,
      url: `${args.baseUrl}/api/app-updates/assets?${query}`,
    };
  };
  const movedAt = Math.max(args.movedAt ?? 0, Number(args.update));
  const again = movedAt > Number(args.update) ? String(movedAt) : "";
  return {
    id: uuidFrom(
      NodeCrypto.createHash("sha256")
        .update(metadataText)
        .update(args.platform)
        .update(again)
        .digest("hex"),
    ),
    createdAt: new Date(movedAt).toISOString(),
    runtimeVersion: args.runtimeVersion,
    launchAsset: asset({ path: files.bundle, ext: "bundle" }, true),
    assets: files.assets.map((f) => asset(f, false)),
    metadata: {},
    extra: expoClient === undefined ? {} : { expoClient },
  };
};

/** `expo-signature` value: RSA-SHA256 (PKCS#1 v1.5) over the part body, as expo-updates checks it. */
export const signatureHeader = (body: string, privateKeyPem: string) =>
  `sig="${NodeCrypto.sign("sha256", Buffer.from(body), privateKeyPem).toString("base64")}", keyid="main", alg="rsa-v1_5-sha256"`;

export const multipart = (
  parts: ReadonlyArray<{ name: string; body: string; headers?: Record<string, string> }>,
) => {
  const boundary = `openbot-${NodeCrypto.randomBytes(12).toString("hex")}`;
  const body =
    parts
      .map((part) =>
        [
          `--${boundary}`,
          "content-type: application/json; charset=utf-8",
          `content-disposition: form-data; name="${part.name}"`,
          ...Object.entries(part.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
          "",
          part.body,
        ].join("\r\n"),
      )
      .join("\r\n") + `\r\n--${boundary}--\r\n`;
  return { boundary, body };
};

/** Where the phone reached us (through Tailscale Serve or directly), for absolute asset URLs. */
const baseUrlOf = (request: HttpServerRequest.HttpServerRequest) => {
  const header = (name: string) => {
    const value = request.headers[name];
    return typeof value === "string" ? value.split(",")[0]?.trim() : undefined;
  };
  const host = header("x-forwarded-host") ?? header("host") ?? "127.0.0.1";
  // Tailscale Serve terminates TLS for *.ts.net names; a bare local address is plain HTTP.
  const tailnet = host.replace(/:\d+$/, "").endsWith(".ts.net");
  const proto = header("x-forwarded-proto") ?? (tailnet ? "https" : "http");
  return `${proto}://${host}`;
};

const error = (status: number, message: string) =>
  HttpServerResponse.jsonUnsafe({ error: message }, { status });

const ManifestRoute = HttpRouter.add(
  "GET",
  "/api/app-updates/manifest",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const { dataDir } = yield* GatewayConfig;
    const query = new URL(request.url, "http://gateway.local").searchParams;
    const header = (name: string) => {
      const value = request.headers[name];
      return typeof value === "string" ? value : undefined;
    };
    const platform = header("expo-platform") ?? query.get("platform") ?? "";
    const runtimeVersion = header("expo-runtime-version") ?? query.get("runtime-version") ?? "";
    if (platform !== "ios" && platform !== "android")
      return error(400, "expo-platform must be ios or android");
    if (!SAFE_SEGMENT.test(runtimeVersion)) return error(400, "missing or invalid runtime version");

    const noUpdate = HttpServerResponse.empty({ status: 204 }).pipe(
      HttpServerResponse.setHeaders({
        "expo-protocol-version": "1",
        "expo-sfv-version": "0",
        "cache-control": "private, max-age=0",
      }),
    );
    const update = latestUpdate(dataDir, runtimeVersion, BUILD.version);
    if (!update) return noUpdate;
    const manifest = yield* Effect.try(() =>
      buildManifest({
        dataDir,
        runtimeVersion,
        update,
        platform,
        baseUrl: baseUrlOf(request),
        movedAt: readState(dataDir).movedAt,
      }),
    ).pipe(Effect.orElseSucceed(() => undefined));
    if (manifest === undefined) return error(500, "the published update is unreadable");
    if (manifest === null) return noUpdate;

    const body = JSON.stringify(manifest);
    const partHeaders: Record<string, string> = {};
    if (header("expo-expect-signature") !== undefined) {
      const key = yield* Effect.try(() =>
        NodeFS.readFileSync(NodePath.join(keysDir(dataDir), "private-key.pem"), "utf8"),
      ).pipe(Effect.orElseSucceed(() => null));
      if (!key) return error(500, "no update signing key on the gateway");
      partHeaders["expo-signature"] = signatureHeader(body, key);
    }
    const response = multipart([
      { name: "manifest", body, headers: partHeaders },
      { name: "extensions", body: JSON.stringify({ assetRequestHeaders: {} }) },
    ]);
    return HttpServerResponse.text(response.body, {
      contentType: `multipart/mixed; boundary=${response.boundary}`,
    }).pipe(
      HttpServerResponse.setHeaders({
        "expo-protocol-version": "1",
        "expo-sfv-version": "0",
        "cache-control": "private, max-age=0",
      }),
    );
  }),
);

const AssetRoute = HttpRouter.add(
  "GET",
  "/api/app-updates/assets",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const { dataDir } = yield* GatewayConfig;
    const query = new URL(request.url, "http://gateway.local").searchParams;
    const runtimeVersion = query.get("runtimeVersion") ?? "";
    const update = query.get("update") ?? "";
    const path = query.get("path") ?? "";
    if (!SAFE_SEGMENT.test(runtimeVersion) || !/^\d+$/.test(update))
      return error(400, "bad asset request");
    const dir = NodePath.join(updatesRoot(dataDir), runtimeVersion, update);
    const file = NodePath.resolve(dir, path);
    // Only files inside that update.
    if (!path || !file.startsWith(dir + NodePath.sep)) return error(400, "bad asset path");
    return yield* HttpServerResponse.file(file, {
      contentType: query.get("contentType") ?? "application/octet-stream",
    }).pipe(
      Effect.map(HttpServerResponse.setHeader("cache-control", "public, max-age=31536000")),
      Effect.orElseSucceed(() => error(404, "not found")),
    );
  }),
);

/** The public half of the signing key, so an app build can embed it. */
const CertificateRoute = HttpRouter.add(
  "GET",
  "/api/app-updates/certificate",
  Effect.gen(function* () {
    const { dataDir } = yield* GatewayConfig;
    return yield* HttpServerResponse.file(NodePath.join(keysDir(dataDir), "certificate.pem"), {
      contentType: "application/x-pem-file",
    }).pipe(
      Effect.orElseSucceed(() =>
        error(404, "no update signing key yet: publish an update first (it creates one)"),
      ),
    );
  }),
);

export const AppUpdateRoutes = Layer.mergeAll(ManifestRoute, AssetRoute, CertificateRoute);
