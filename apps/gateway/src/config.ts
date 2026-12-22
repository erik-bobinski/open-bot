import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

export const DEFAULT_PORT = 4773;

export interface GatewayConfigShape {
  readonly host: string;
  readonly port: number;
  readonly dataDir: string;
  readonly dbPath: string;
  readonly token: Redacted.Redacted<string>;
  /** Built web UI to serve at `/` (so phones/browsers on the tailnet work too). */
  readonly webDistDir: string | null;
  readonly defaultCwd: string;
  /** Extra origins allowed to open the websocket (besides same-origin and openbot://). */
  readonly allowedOrigins: ReadonlyArray<string>;
}

export class GatewayConfig extends Context.Service<GatewayConfig, GatewayConfigShape>()(
  "open-bot/GatewayConfig",
) {}

export interface GatewayFlags {
  readonly host: string | undefined;
  readonly port: number | undefined;
  readonly dataDir: string | undefined;
}

const defaultDataDir = () =>
  process.env.OPEN_BOT_HOME ?? NodePath.join(NodeOS.homedir(), ".open-bot");

/**
 * The pairing token lives in `<dataDir>/token` (0600). Generated on first run.
 * Anyone with it can drive agents and the desktop, so it is the one secret that matters.
 */
const loadOrCreateToken = (dataDir: string): string => {
  const file = NodePath.join(dataDir, "token");
  if (NodeFS.existsSync(file)) return NodeFS.readFileSync(file, "utf8").trim();
  const token = NodeCrypto.randomBytes(24).toString("base64url");
  NodeFS.writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return token;
};

const findWebDist = (): string | null => {
  const candidates = [
    process.env.OPEN_BOT_WEB_DIST,
    // running from source: apps/gateway/src -> apps/web/dist
    NodePath.resolve(import.meta.dirname, "../../web/dist"),
    // bundled: apps/gateway/dist -> apps/gateway/dist/client
    NodePath.resolve(import.meta.dirname, "client"),
  ];
  for (const c of candidates) {
    if (c && NodeFS.existsSync(NodePath.join(c, "index.html"))) return c;
  }
  return null;
};

export const make = (flags: GatewayFlags) =>
  Effect.sync((): GatewayConfigShape => {
    const dataDir = flags.dataDir ?? defaultDataDir();
    NodeFS.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    // MCP children the agents spawn (memory) locate the gateway's database through this.
    process.env.OPEN_BOT_HOME = dataDir;
    const envPort = process.env.OPEN_BOT_PORT ? Number(process.env.OPEN_BOT_PORT) : undefined;
    return {
      host: flags.host ?? process.env.OPEN_BOT_HOST ?? "127.0.0.1",
      port: flags.port ?? envPort ?? DEFAULT_PORT,
      dataDir,
      dbPath: NodePath.join(dataDir, "gateway.sqlite"),
      token: Redacted.make(process.env.OPEN_BOT_TOKEN ?? loadOrCreateToken(dataDir)),
      webDistDir: findWebDist(),
      defaultCwd: process.env.OPEN_BOT_DEFAULT_CWD ?? NodeOS.homedir(),
      allowedOrigins: (process.env.OPEN_BOT_ALLOWED_ORIGINS ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    };
  });

export const layer = (flags: GatewayFlags) => Layer.effect(GatewayConfig, make(flags));
