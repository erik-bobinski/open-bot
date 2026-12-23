import type { AppCheck, AppConnection } from "@open-bot/contracts";

import { JsonRpcPeer, methodNotFound } from "./providers/jsonRpc.ts";
import { agentEnv } from "./providers/process.ts";
import { BUILD } from "./version.ts";

/**
 * Connected apps are MCP servers: each bot it applies to gets it next to
 * its own memory/computer servers, on every provider. This module names them, shapes them for
 * each provider, and test-starts one to list its tools.
 */

const RESERVED = new Set(["open-memory", "open-computer"]);

/** A stable server key per app: its name as a slug, made unique among the bot's apps. */
export const serverKeys = (apps: ReadonlyArray<AppConnection>): Map<string, string> => {
  const keys = new Map<string, string>();
  const used = new Set<string>(RESERVED);
  for (const app of apps) {
    const base =
      app.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 32) || "app";
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
    used.add(key);
    keys.set(app.id, key);
  }
  return keys;
};

/** Claude Agent SDK `mcpServers` entries. */
export const claudeServers = (apps: ReadonlyArray<AppConnection>) => {
  const keys = serverKeys(apps);
  return Object.fromEntries(
    apps.map((app) => [
      keys.get(app.id)!,
      app.transport === "http"
        ? { type: "http" as const, url: app.url, headers: { ...app.headers } }
        : {
            type: "stdio" as const,
            command: app.command,
            args: [...app.args],
            ...(Object.keys(app.env).length ? { env: { ...agentEnv(), ...app.env } } : {}),
          },
    ]),
  );
};

/** Codex `config` overrides (`mcp_servers.<key>.*`); Codex wants underscores in keys. */
export const codexServers = (apps: ReadonlyArray<AppConnection>): Record<string, unknown> => {
  const keys = serverKeys(apps);
  const config: Record<string, unknown> = {};
  for (const app of apps) {
    const key = `mcp_servers.${keys.get(app.id)!.replace(/-/g, "_")}`;
    if (app.transport === "http") {
      config[`${key}.url`] = app.url;
      if (Object.keys(app.headers).length) config[`${key}.http_headers`] = { ...app.headers };
    } else {
      config[`${key}.command`] = app.command;
      config[`${key}.args`] = [...app.args];
      if (Object.keys(app.env).length) config[`${key}.env`] = { ...app.env };
    }
  }
  return config;
};

/** ACP `mcpServers` entries. */
export const acpServers = (apps: ReadonlyArray<AppConnection>) => {
  const keys = serverKeys(apps);
  const pairs = (record: Record<string, string>) =>
    Object.entries(record).map(([name, value]) => ({ name, value }));
  return apps.map((app) =>
    app.transport === "http"
      ? { type: "http", name: keys.get(app.id)!, url: app.url, headers: pairs(app.headers) }
      : { name: keys.get(app.id)!, command: app.command, args: [...app.args], env: pairs(app.env) },
  );
};

/** Tells a session when its apps changed (it then restarts, resuming the chat). */
export const appsStamp = (apps: ReadonlyArray<AppConnection>): string =>
  apps.map((a) => `${a.id}@${a.updatedAt}`).join(",");

const PROTOCOL = "2025-06-18";
const CLIENT = { name: "open-bot", version: BUILD.version };
const CHECK_MS = 90_000;

type Tool = { name: string; description?: string };
const toTools = (result: any): AppCheck["tools"] =>
  ((result?.tools ?? []) as Tool[]).map((t) => ({
    name: String(t.name),
    description: String(t.description ?? "").slice(0, 300),
  }));

const withTimeout = <T>(promise: Promise<T>, what: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} took too long`)), CHECK_MS);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e as Error);
      },
    );
  });

const checkStdio = async (app: AppConnection, env: Record<string, string>): Promise<AppCheck> => {
  let exitNote = "";
  const peer = new JsonRpcPeer({
    command: app.command,
    args: app.args,
    env: { ...env, ...app.env },
    jsonrpc2: true,
    onNotification: () => {},
    onRequest: (method) => Promise.reject(methodNotFound(method)),
    onExit: (code, stderr) => {
      exitNote = /ENOENT/.test(stderr)
        ? `the gateway has no command "${app.command}"`
        : `exited (${code}): ${stderr.trim().split("\n").slice(-3).join(" ").slice(0, 400)}`;
    },
  });
  try {
    await withTimeout(
      peer.request("initialize", {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: CLIENT,
      }),
      "Starting it",
    );
    peer.notify("notifications/initialized");
    const tools = await withTimeout(peer.request("tools/list", {}), "Listing its tools");
    return { ok: true, tools: toTools(tools), error: null };
  } catch (e) {
    return { ok: false, tools: [], error: exitNote || (e as Error).message };
  } finally {
    peer.kill();
  }
};

/** Streamable HTTP: JSON or an SSE stream carrying the reply. */
const checkHttp = async (app: AppConnection): Promise<AppCheck> => {
  let session: string | null = null;
  let id = 0;
  const post = async (body: Record<string, unknown>) => {
    const response = await fetch(app.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL,
        ...(session ? { "mcp-session-id": session } : {}),
        ...app.headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
      signal: AbortSignal.timeout(CHECK_MS),
    });
    session = response.headers.get("mcp-session-id") ?? session;
    if (!response.ok) {
      const text = (await response.text()).slice(0, 300);
      throw new Error(`HTTP ${response.status}${text ? `: ${text}` : ""}`);
    }
    if (!("id" in body)) return null;
    const text = await response.text();
    const messages = (response.headers.get("content-type") ?? "").includes("text/event-stream")
      ? text
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim())
      : [text];
    for (const m of messages) {
      try {
        const msg = JSON.parse(m);
        if (msg.id === body.id) {
          if (msg.error) throw new Error(msg.error.message ?? JSON.stringify(msg.error));
          return msg.result;
        }
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
    throw new Error("no reply");
  };
  try {
    await post({
      id: ++id,
      method: "initialize",
      params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT },
    });
    await post({ method: "notifications/initialized" });
    const tools = await post({ id: ++id, method: "tools/list", params: {} });
    return { ok: true, tools: toTools(tools), error: null };
  } catch (e) {
    return { ok: false, tools: [], error: (e as Error).message };
  }
};

/** Start the app once and list its tools (Connect apps → Check). */
export const checkApp = (app: AppConnection, env: Record<string, string>): Promise<AppCheck> =>
  app.transport === "http" ? checkHttp(app) : checkStdio(app, env);
