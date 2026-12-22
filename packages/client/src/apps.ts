import type { AppCheck, AppConnection, AppInput } from "@open-bot/contracts";
import { useCallback, useEffect } from "react";
import { create } from "zustand";

import { call } from "./rpc/gateway.ts";

/**
 * Connect apps: well-known MCP servers that run on
 * the gateway host (stdio, via npx/uvx) or remotely (http). A catalog entry fills in the app; its
 * `fields` are the few things you have to type (a token, a folder), and where they go.
 */
export type AppField =
  | {
      readonly to: "env";
      readonly name: string;
      readonly label: string;
      readonly secret?: boolean;
      readonly placeholder?: string;
    }
  | {
      readonly to: "header";
      readonly name: string;
      readonly prefix?: string;
      readonly label: string;
      readonly secret?: boolean;
      readonly placeholder?: string;
    }
  | {
      readonly to: "arg";
      readonly index: number;
      readonly label: string;
      readonly placeholder?: string;
    }
  | {
      readonly to: "url";
      readonly label: string;
      readonly placeholder?: string;
      readonly suffix?: string;
    };

export interface CatalogApp {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: AppCategory;
  /** Brand-ish tile colour for the letter icon. */
  readonly color: string;
  readonly input: Pick<AppInput, "transport" | "command" | "args" | "url" | "env" | "headers">;
  readonly fields: ReadonlyArray<AppField>;
  /** Where to get the token etc. */
  readonly help?: string;
}

export const APP_CATEGORIES = [
  "Developer tools",
  "Productivity",
  "Communication",
  "Research",
  "Data & analytics",
  "Finance",
  "Home",
] as const;
export type AppCategory = (typeof APP_CATEGORIES)[number];

const stdio = (command: string, args: string[], env: Record<string, string> = {}) =>
  ({ transport: "stdio", command, args, url: "", env, headers: {} }) as const;
const http = (url: string, headers: Record<string, string> = {}) =>
  ({ transport: "http", command: "", args: [], url, env: {}, headers }) as const;

export const APP_CATALOG: ReadonlyArray<CatalogApp> = [
  {
    id: "github",
    name: "GitHub",
    description: "Issues, pull requests, code search and Actions across your repos.",
    category: "Developer tools",
    color: "#24292f",
    input: http("https://api.githubcopilot.com/mcp/", { Authorization: "" }),
    fields: [
      {
        to: "header",
        name: "Authorization",
        prefix: "Bearer ",
        label: "Personal access token",
        secret: true,
        placeholder: "github_pat_…",
      },
    ],
    help: "github.com → Settings → Developer settings → Personal access tokens.",
  },
  {
    id: "playwright",
    name: "Playwright",
    description: "Drive a real browser: open pages, click, fill forms, read what's on screen.",
    category: "Developer tools",
    color: "#2ead33",
    input: stdio("npx", ["-y", "@playwright/mcp@latest", "--headless"]),
    fields: [],
  },
  {
    id: "context7",
    name: "Context7",
    description: "Up-to-date docs and code examples for any library, straight into the prompt.",
    category: "Developer tools",
    color: "#0b7a5e",
    input: stdio("npx", ["-y", "@upstash/context7-mcp"]),
    fields: [],
  },
  {
    id: "supabase",
    name: "Supabase",
    description: "Query and manage your Supabase projects, tables and edge functions.",
    category: "Developer tools",
    color: "#3ecf8e",
    input: stdio("npx", ["-y", "@supabase/mcp-server-supabase@latest"], {
      SUPABASE_ACCESS_TOKEN: "",
    }),
    fields: [
      {
        to: "env",
        name: "SUPABASE_ACCESS_TOKEN",
        label: "Access token",
        secret: true,
        placeholder: "sbp_…",
      },
    ],
    help: "supabase.com → Account → Access tokens.",
  },
  {
    id: "filesystem",
    name: "Folder",
    description: "Read and write files in one folder on the gateway, outside the bot's own.",
    category: "Developer tools",
    color: "#6b7280",
    input: stdio("npx", ["-y", "@modelcontextprotocol/server-filesystem", ""]),
    fields: [{ to: "arg", index: 2, label: "Folder", placeholder: "/home/you/notes" }],
  },
  {
    id: "notion",
    name: "Notion",
    description: "Search, read and update pages and databases in your workspace.",
    category: "Productivity",
    color: "#111111",
    input: stdio("npx", ["-y", "@notionhq/notion-mcp-server"], { NOTION_TOKEN: "" }),
    fields: [
      {
        to: "env",
        name: "NOTION_TOKEN",
        label: "Integration token",
        secret: true,
        placeholder: "ntn_…",
      },
    ],
    help: "notion.so/profile/integrations → New integration, then share pages with it.",
  },
  {
    id: "slack",
    name: "Slack",
    description: "Read channels and threads, and post messages as your Slack app.",
    category: "Communication",
    color: "#4a154b",
    input: stdio("npx", ["-y", "@modelcontextprotocol/server-slack"], {
      SLACK_BOT_TOKEN: "",
      SLACK_TEAM_ID: "",
    }),
    fields: [
      {
        to: "env",
        name: "SLACK_BOT_TOKEN",
        label: "Bot token",
        secret: true,
        placeholder: "xoxb-…",
      },
      { to: "env", name: "SLACK_TEAM_ID", label: "Workspace ID", placeholder: "T01234567" },
    ],
    help: "api.slack.com/apps → your app → OAuth & Permissions.",
  },
  {
    id: "fetch",
    name: "Fetch",
    description: "Fetch any web page and read it as clean markdown.",
    category: "Research",
    color: "#0ea5e9",
    input: stdio("uvx", ["mcp-server-fetch"]),
    fields: [],
  },
  {
    id: "brave-search",
    name: "Brave Search",
    description: "Web, news and image search with Brave's independent index.",
    category: "Research",
    color: "#fb542b",
    input: stdio("npx", ["-y", "@brave/brave-search-mcp-server"], { BRAVE_API_KEY: "" }),
    fields: [{ to: "env", name: "BRAVE_API_KEY", label: "API key", secret: true }],
    help: "brave.com/search/api — the free plan works.",
  },
  {
    id: "postgres",
    name: "Postgres",
    description: "Look at the schema and run read-only queries on a Postgres database.",
    category: "Data & analytics",
    color: "#336791",
    input: stdio("npx", ["-y", "@modelcontextprotocol/server-postgres", ""]),
    fields: [
      {
        to: "arg",
        index: 2,
        label: "Connection URL",
        placeholder: "postgresql://user:pass@host/db",
      },
    ],
  },
  {
    id: "sqlite",
    name: "SQLite",
    description: "Query and change a SQLite database file on the gateway.",
    category: "Data & analytics",
    color: "#0f80cc",
    input: stdio("uvx", ["mcp-server-sqlite", "--db-path", ""]),
    fields: [{ to: "arg", index: 2, label: "Database file", placeholder: "/home/you/data.db" }],
  },
  {
    id: "clickhouse",
    name: "ClickHouse",
    description: "Explore databases and run SQL on a ClickHouse server.",
    category: "Data & analytics",
    color: "#f5c800",
    input: stdio("uvx", ["mcp-clickhouse"], {
      CLICKHOUSE_HOST: "",
      CLICKHOUSE_USER: "",
      CLICKHOUSE_PASSWORD: "",
      CLICKHOUSE_PORT: "8443",
      CLICKHOUSE_SECURE: "true",
    }),
    fields: [
      { to: "env", name: "CLICKHOUSE_HOST", label: "Host", placeholder: "clickhouse.example.com" },
      { to: "env", name: "CLICKHOUSE_USER", label: "User" },
      { to: "env", name: "CLICKHOUSE_PASSWORD", label: "Password", secret: true },
    ],
  },
  {
    id: "stripe",
    name: "Stripe",
    description: "Customers, payments, invoices and products in your Stripe account.",
    category: "Finance",
    color: "#635bff",
    input: stdio("npx", ["-y", "@stripe/mcp", "--tools=all"], { STRIPE_SECRET_KEY: "" }),
    fields: [
      {
        to: "env",
        name: "STRIPE_SECRET_KEY",
        label: "Secret key",
        secret: true,
        placeholder: "sk_live_… or rk_…",
      },
    ],
    help: "dashboard.stripe.com/apikeys — a restricted key is safest.",
  },
  {
    id: "home-assistant",
    name: "Home Assistant",
    description: "See and control your lights, sensors and automations.",
    category: "Home",
    color: "#18bcf2",
    input: http("", { Authorization: "" }),
    fields: [
      {
        to: "url",
        label: "Home Assistant URL",
        placeholder: "http://homeassistant.local:8123",
        suffix: "/api/mcp",
      },
      {
        to: "header",
        name: "Authorization",
        prefix: "Bearer ",
        label: "Long-lived access token",
        secret: true,
      },
    ],
    help: "Add the Model Context Protocol Server integration in Home Assistant, then make a token under your profile → Security.",
  },
];

export const catalogApp = (id: string | null) => APP_CATALOG.find((a) => a.id === id);

/** A blank app (Custom) or one from the catalog. */
export const newAppInput = (entry?: CatalogApp): AppInput => ({
  name: entry?.name ?? "",
  catalogId: entry?.id ?? null,
  ...(entry?.input ?? stdio("", [])),
  args: [...(entry?.input.args ?? [])],
  env: { ...entry?.input.env },
  headers: { ...entry?.input.headers },
  enabled: true,
  botIds: null,
});

/** A field's current value in `input`. */
export const fieldValue = (input: AppInput, field: AppField): string => {
  switch (field.to) {
    case "env":
      return input.env[field.name] ?? "";
    case "header": {
      const v = input.headers[field.name] ?? "";
      return field.prefix && v.startsWith(field.prefix) ? v.slice(field.prefix.length) : v;
    }
    case "arg":
      return input.args[field.index] ?? "";
    case "url":
      return field.suffix && input.url.endsWith(field.suffix)
        ? input.url.slice(0, -field.suffix.length)
        : input.url;
  }
};

export const withField = (input: AppInput, field: AppField, value: string): AppInput => {
  switch (field.to) {
    case "env":
      return { ...input, env: { ...input.env, [field.name]: value } };
    case "header":
      return {
        ...input,
        headers: { ...input.headers, [field.name]: value ? `${field.prefix ?? ""}${value}` : "" },
      };
    case "arg": {
      const args = [...input.args];
      args[field.index] = value;
      return { ...input, args };
    }
    case "url":
      return { ...input, url: value ? `${value.replace(/\/+$/, "")}${field.suffix ?? ""}` : "" };
  }
};

export const inputFromApp = (app: AppConnection): AppInput => ({
  name: app.name,
  catalogId: app.catalogId,
  transport: app.transport,
  command: app.command,
  args: [...app.args],
  url: app.url,
  env: { ...app.env },
  headers: { ...app.headers },
  enabled: app.enabled,
  botIds: app.botIds ? [...app.botIds] : null,
});

// ── state ───────────────────────────────────────────────────────────────────────
export const useApps = create<{
  readonly apps: ReadonlyArray<AppConnection> | null;
  readonly error: string | null;
  /** Last Check result per app id. */
  readonly checks: Readonly<Record<string, AppCheck | "checking">>;
}>(() => ({ apps: null, error: null, checks: {} }));

export const loadApps = () =>
  call((c) => c["apps.list"]())
    .then((apps) => useApps.setState({ apps, error: null }))
    .catch((e: unknown) => useApps.setState({ error: e instanceof Error ? e.message : String(e) }));

export function useAppsLoaded() {
  const apps = useApps((s) => s.apps);
  const load = useCallback(() => void loadApps(), []);
  useEffect(load, [load]);
  return apps;
}

export async function saveApp(id: string | null, input: AppInput): Promise<AppConnection> {
  const app = await call((c) => c["apps.save"]({ id, input }));
  await loadApps();
  return app;
}

export async function removeApp(id: string) {
  await call((c) => c["apps.delete"]({ id }));
  await loadApps();
}

export async function checkApp(id: string): Promise<AppCheck> {
  useApps.setState((s) => ({ checks: { ...s.checks, [id]: "checking" } }));
  const result = await call((c) => c["apps.check"]({ id })).catch((e: unknown): AppCheck => ({
    ok: false,
    tools: [],
    error: e instanceof Error ? e.message : String(e),
  }));
  useApps.setState((s) => ({ checks: { ...s.checks, [id]: result } }));
  return result;
}

/** Turn an app on or off for one bot (an app on for every bot becomes a list without this one). */
export async function setAppForBot(
  app: AppConnection,
  botId: string,
  on: boolean,
  allBotIds: ReadonlyArray<string>,
) {
  const current = app.botIds ?? allBotIds;
  const next = on ? [...new Set([...current, botId])] : current.filter((id) => id !== botId);
  const botIds = allBotIds.every((id) => next.includes(id)) ? null : next;
  await saveApp(app.id, { ...inputFromApp(app), enabled: app.enabled || on, botIds });
}
