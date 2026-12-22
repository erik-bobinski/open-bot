import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import { CARD_TONES, cardReply, parseCard } from "@open-bot/contracts/cards";
import { AVATAR_COLOR_NAMES, AVATAR_SHAPES } from "@open-bot/contracts/looks";
import { REACTIONS } from "@open-bot/contracts/reactions";

import {
  forgetMemory,
  listMemories,
  MAX_BODY,
  type MemoryEntry,
  openMemoryDb,
  saveMemory,
  searchMemories,
  updateMemory,
} from "../memory/memoryDb.ts";

/**
 * `open-bot-gateway mcp-memory --bot <id> --data-dir <dir>`: the bot's long-term memory tools.
 * Every provider launches it as an MCP child bound to one bot (the bot id is in the command
 * line, never chosen by the model), and the tools are pre-approved: a bot saves
 * what it learns without asking. See memory/memoryDb.ts for the model.
 */
export const MEMORY_SERVER_NAME = "open-memory";
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly readOnly: boolean;
}

export const MEMORY_TOOLS: ReadonlyArray<Tool> = [
  {
    name: "memory_save",
    description: `Remember something durable for future chats: a preference, standing rule, fact, decision, or a short dated note about finished work. One fact per call, at most ${MAX_BODY} characters, written to make sense out of context. Set shared=true only for facts about the user themselves (name, time zone, how they like to work) so their other bots know them too. Never store secrets or credentials.`,
    inputSchema: {
      type: "object",
      properties: {
        fact: { type: "string" },
        shared: { type: "boolean", default: false },
      },
      required: ["fact"],
    },
    readOnly: false,
  },
  {
    name: "memory_search",
    description:
      "Search long-term memory by keywords. Use before answering anything that may depend on earlier chats.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    readOnly: true,
  },
  {
    name: "memory_list",
    description:
      "List everything you remember (shared facts first, then your own, newest first). Use when the user asks what you remember.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
  },
  {
    name: "memory_update",
    description: "Correct or refresh a memory by id (ids are shown in brackets in memory lists).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, fact: { type: "string" } },
      required: ["id", "fact"],
    },
    readOnly: false,
  },
  {
    name: "memory_forget",
    description:
      "Delete a memory by id, e.g. when the user asks you to forget something or it's no longer true.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    readOnly: false,
  },
];

/** Claude Code ids for these tools — all pre-approved. */
/**
 * Asking the user for a secret (T3 Code's request_secret). Lives in this per-bot server because
 * every agent already runs it; the gateway shows the card and writes the files.
 */
const SECRET_TOOL: Tool = {
  name: "request_secret",
  description:
    'Ask the user for a secret only they can give (a sudo password, login, token, PIN or pairing code) in a private card in the chat; never ask for one in your reply. One value per field; use several fields for values that go together (e.g. email + password). Returns a file path per field: the value is never shown to you, and the file is deleted when your turn ends. Read it only inside the command that needs it, e.g. `sudo -S -p \'\' <cmd> < "$file"` (the password takes stdin, so pass other input as file arguments) or `tool --token "$(cat "$file")"`. Never print, echo, copy or save the value. If the user declines, carry on without it or explain what you couldn\'t do.',
  inputSchema: {
    type: "object",
    properties: {
      label: {
        type: "string",
        description: 'What you need, e.g. "sudo password for this server".',
      },
      reason: { type: "string", description: "One sentence on what you'll use it for." },
      fields: {
        type: "array",
        description: "Values to ask for; omit for a single value.",
        items: {
          type: "object",
          properties: { name: { type: "string" }, label: { type: "string" } },
          required: ["name", "label"],
        },
      },
    },
    required: ["label", "reason"],
  },
  readOnly: false,
};

/** A card in the chat instead of a paragraph (packages/contracts/src/cards.ts). */
const CARD_TOOL: Tool = {
  name: "show_card",
  description:
    "Show the user something with a state as a card in the chat instead of describing it: a delivery, an order, a price, a booking, an event, a build or pull request, a service's health, search results. One card per thing; call it again for the next. The card shows above your reply, so keep the reply to a line or two that adds something, and don't repeat the card in it. Only put in what you actually found.",
  inputSchema: {
    type: "object",
    properties: {
      source: {
        type: "object",
        description: "Where it's from. The site's logo is shown.",
        properties: {
          name: { type: "string", description: 'e.g. "Amazon".' },
          site: { type: "string", description: 'Its domain, e.g. "amazon.com".' },
        },
        required: ["name"],
      },
      title: {
        type: "string",
        description: 'The one thing to know, e.g. "Delivered, left at the front door".',
      },
      subtitle: { type: "string", description: 'What it\'s about, e.g. "2 × AA batteries".' },
      detail: {
        type: "string",
        description: 'Fine print, e.g. "Order 123-456 · arrived 3:38 PM".',
      },
      status: {
        type: "object",
        description: "A short badge.",
        properties: {
          text: { type: "string", description: 'e.g. "Delivered", "Late", "Down 12%".' },
          tone: { type: "string", enum: [...CARD_TONES] },
        },
        required: ["text"],
      },
      progress: {
        type: "object",
        description: "For things that move through steps (2 to 6), like a delivery or a build.",
        properties: {
          steps: {
            type: "array",
            items: { type: "string" },
            description: 'e.g. ["Ordered", "Shipped", "Out for delivery", "Delivered"].',
          },
          current: { type: "string", description: "The step it's at now." },
          failed: { type: "boolean", description: "It's stuck or went wrong at that step." },
        },
        required: ["steps", "current"],
      },
      fields: {
        type: "array",
        description: "Up to 6 facts.",
        items: {
          type: "object",
          properties: { label: { type: "string" }, value: { type: "string" } },
          required: ["label", "value"],
        },
      },
      items: {
        type: "array",
        description: "Up to 8 rows, for a list of things.",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            detail: { type: "string" },
            tone: { type: "string", enum: [...CARD_TONES] },
            url: { type: "string" },
          },
          required: ["title"],
        },
      },
      trend: {
        type: "array",
        items: { type: "number" },
        description: "Values over time, oldest first, drawn as a line (a price, say).",
      },
      links: {
        type: "array",
        description: "Up to 3 buttons, the main one first.",
        items: {
          type: "object",
          properties: { label: { type: "string" }, url: { type: "string" } },
          required: ["label", "url"],
        },
      },
    },
    required: ["source", "title"],
  },
  readOnly: true,
};

/** Crons: scheduled jobs the bot sets up when asked. */
const CRON_TOOLS: ReadonlyArray<Tool> = [
  {
    name: "cron_create",
    description:
      'Set up a cron: a job the gateway runs on a schedule by sending `instruction` to you in this chat, e.g. "check example.com/status every 4 hours and tell me if it changed". Only when the user asks for something recurring or scheduled. `schedule` is a 5-field cron expression (minute hour day-of-month month day-of-week) in `timezone` (default: the gateway\'s), at least 5 minutes apart, e.g. "0 */4 * * *" or "0 8 * * mon-fri". `when` says the same in words ("Every 4 hours"). Write `instruction` so it makes sense on its own when it arrives later: what to do, where, and what to report. It first runs at its next scheduled time (the user can Test it now from the bot\'s details). Tell the user its name, when it runs and when it runs next.',
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: 'Short name, e.g. "Status page check".' },
        schedule: { type: "string" },
        when: { type: "string" },
        instruction: { type: "string" },
        timezone: { type: "string", description: "IANA zone, e.g. Europe/London." },
      },
      required: ["name", "schedule", "when", "instruction"],
    },
    readOnly: false,
  },
  {
    name: "cron_list",
    description: "List your crons: id, name, schedule, when, instruction, active, next run.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
  },
  {
    name: "cron_update",
    description:
      "Change one of your crons (from cron_list): any of name, schedule (with when), timezone, instruction, or active (false pauses it). When the user asks you to edit a cron.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        schedule: { type: "string" },
        when: { type: "string" },
        instruction: { type: "string" },
        timezone: { type: "string" },
        active: { type: "boolean" },
      },
      required: ["id"],
    },
    readOnly: false,
  },
  {
    name: "cron_delete",
    description: "Delete one of your crons (from cron_list), when the user asks.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    readOnly: false,
  },
];

/**
 * The user's Vault: logins and secrets saved in Settings → Vault. The gateway keeps
 * the values (never this process, which only sees the memory database) and hands them over as
 * private files, after asking the user unless the item says bots can use it without asking.
 */
const VAULT_TOOLS: ReadonlyArray<Tool> = [
  {
    name: "vault_list",
    description:
      "List the logins and secrets the user saved for you in their Vault: names, sites and usernames, never values. Check it whenever a task needs a credential (an API token, a password, a website login) before asking the user for one.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
  },
  {
    name: "vault_use",
    description:
      'Use a Vault item by name (from vault_list). Some items ask the user first, so this may wait for them. Returns the username in clear (logins) and a file path for each value: the password (logins) or the secret, plus notes when there are any. The value is never shown to you, and the file is deleted when your turn ends. Read it only inside the command that needs it, e.g. `GITHUB_TOKEN="$(cat "$file")" gh api user` or `curl -u "user:$(cat "$file")" …`. Never print, echo, copy or save the value. If it\'s declined, carry on without it or explain what you couldn\'t do.',
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: 'The item\'s name, e.g. "GitHub" or "GITHUB_TOKEN".' },
      },
      required: ["name"],
    },
    readOnly: false,
  },
];

/**
 * Calls the gateway that runs this bot (owner token from its data dir). Plain node:http rather
 * than fetch: fetch gives up waiting for response headers after 5 minutes, and an answer here
 * (the user approving a vault item, another bot's reply) can take up to 10.
 */
const callGateway = async (
  dataDir: string,
  gateway: string,
  path: string,
  body: unknown,
  timeoutMs = 30_000,
): Promise<unknown> => {
  if (!gateway) throw new Error("The gateway address is unknown.");
  const token = NodeFS.readFileSync(NodePath.join(dataDir, "token"), "utf8").trim();
  const { status, text } = await new Promise<{ status: number; text: string }>(
    (resolve, reject) => {
      const req = NodeHttp.request(
        new URL(path, gateway),
        {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(timeoutMs),
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => (text += chunk));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
          res.on("error", reject);
        },
      );
      req.on("error", (e) =>
        reject(e.name === "AbortError" ? new Error("The gateway didn't answer in time.") : e),
      );
      req.end(JSON.stringify(body));
    },
  );
  let out: { value?: unknown; error?: string };
  try {
    out = JSON.parse(text) as typeof out;
  } catch {
    throw new Error(`HTTP ${status}`);
  }
  if (status < 200 || status >= 300 || out.error) throw new Error(out.error ?? `HTTP ${status}`);
  return out.value;
};

const fmtTime = (ms: unknown, timeZone: string) =>
  typeof ms === "number"
    ? new Date(ms).toLocaleString("en-US", {
        timeZone,
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      })
    : "not scheduled";

const describeCron = (c: any) =>
  `[${c.id}] ${c.name} — ${c.when} (${c.schedule}, ${c.timezone})${c.active ? "" : " — paused"}; next run: ${fmtTime(c.nextRunAt, c.timezone)}\n  instruction: ${c.instruction}`;

/** Reactions: an emoji on the user's message. */
const REACT_TOOL: Tool = {
  name: "react",
  description:
    "Put an emoji on the user's message, the way people do in a chat: 👍 got it or agreed, ❤️ something kind or lovely, 😂 it's funny, 🎉 good news or something finished, 👀 you're looking into it, 👎 a clear no. Use it when it fits, not on every message, and don't mention it. When a reaction says it all (they thanked you, or said ok), react and end your turn without writing anything.",
  inputSchema: {
    type: "object",
    properties: {
      emoji: { type: "string", enum: REACTIONS },
      words: {
        type: "string",
        description:
          "For an earlier message: some words from it, exactly as written. Leave out for the latest.",
      },
    },
    required: ["emoji"],
  },
  readOnly: false,
};

/** Connected bots: ask a teammate bot and get its answer back. */
const BOT_TOOLS: ReadonlyArray<Tool> = [
  {
    name: "bots_list",
    description:
      "List the user's other bots (your teammates): name, what each is for, provider and model, and whether it's busy. Use it to find a bot that knows about something, before ask_bot.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
  },
  {
    name: "bot_create",
    description:
      "Make a new bot for the user, when they ask for one or agree to your suggestion. It shows up in their app right away, with its own chat, memory and icon. Always use this to make bots; never go through the app's database, code or API. `instructions` are all it knows about its job, so write them in full: what it does, for whom, how it should sound, what to check, what to never do. It gets an icon none of the user's bots has, so they can tell them apart: suggest one that suits its job, and a taken one is swapped for a free one.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Short and unique, up to 40 characters." },
        instructions: { type: "string", description: 'Its job, written to it ("You …").' },
        icon: { type: "string", enum: AVATAR_SHAPES, description: "Optional." },
        color: { type: "string", enum: AVATAR_COLOR_NAMES, description: "Optional." },
        agent: {
          type: "string",
          enum: ["codex", "claude", "antigravity"],
          description: "What it runs on. Leave out for the same as you.",
        },
        folder: { type: "string", description: "Where it works. Leave out for the same as you." },
        permissions: {
          type: "string",
          enum: ["approval-required", "auto-accept-edits", "full-access"],
          description:
            "Leave out unless the user said: it then has full access. If that's more than you have, they're asked to allow it.",
        },
        own_desktop: {
          type: "boolean",
          description: "True when it needs a browser or other apps: a desktop of its own.",
        },
      },
      required: ["name", "instructions"],
    },
    readOnly: false,
  },
  {
    name: "ask_bot",
    description:
      "Ask another of the user's bots (by name, from bots_list) something it knows or can do, and get its answer. Your message goes into that bot's chat as from you (the user can see it there); it works on it with its own memory, files and tools (anything it needs approved is asked in its chat), and its reply comes back here. Waits up to 10 minutes, and behind anything it's already doing. Write the message so it makes sense on its own: what you need and why. Don't ask the bot that asked you, and don't use it for things you can do yourself.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: 'The bot\'s name, e.g. "Research".' },
        message: { type: "string", description: "What to ask it." },
      },
      required: ["name", "message"],
    },
    readOnly: false,
  },
];

/** Group chats: several bots and the user in one chat. */
const GROUP_TOOLS: ReadonlyArray<Tool> = [
  {
    name: "group_chat_create",
    description:
      "Create a group chat with the user, you and other bots of theirs (names from bots_list; up to 6 bots), when the user asks for one. Every bot in it reads each message and answers when it has something to add; it shows in the user's chat list. `message` is your first message there: say what it's about, so the others can start.",
    inputSchema: {
      type: "object",
      properties: {
        bots: {
          type: "array",
          items: { type: "string" },
          description: "The other bots' names. You're in it already.",
        },
        name: { type: "string", description: "Short name; empty: the bots' names." },
        purpose: { type: "string", description: "What it's for. Every bot in it reads this." },
        message: { type: "string", description: "Your opening message (optional)." },
      },
      required: ["bots"],
    },
    readOnly: false,
  },
  {
    name: "group_chat_list",
    description: "List the group chats you're in: name, bots, and what each is for.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
  },
  {
    name: "group_chat_update",
    description:
      "Change a group chat you're in, when the user asks: add or remove bots (by name), rename it, or change what it's for.",
    inputSchema: {
      type: "object",
      properties: {
        group: { type: "string", description: "Its name, from group_chat_list." },
        add: { type: "array", items: { type: "string" } },
        remove: { type: "array", items: { type: "string" } },
        name: { type: "string" },
        purpose: { type: "string" },
      },
      required: ["group"],
    },
    readOnly: false,
  },
  {
    name: "group_chat_post",
    description:
      "Post a message, as you, in a group chat you're in, from another chat or a cron. The user and the bots there see it, and bots may answer there (you don't get their answers back). Not for the chat you're in now: just reply.",
    inputSchema: {
      type: "object",
      properties: {
        group: { type: "string", description: "Its name, from group_chat_list." },
        message: { type: "string" },
      },
      required: ["group", "message"],
    },
    readOnly: false,
  },
];

const ALL_TOOLS = [
  ...MEMORY_TOOLS,
  CARD_TOOL,
  REACT_TOOL,
  SECRET_TOOL,
  ...VAULT_TOOLS,
  ...CRON_TOOLS,
  ...BOT_TOOLS,
  ...GROUP_TOOLS,
];

export const MEMORY_TOOL_IDS = ALL_TOOLS.map((t) => `mcp__${MEMORY_SERVER_NAME}__${t.name}`);

/**
 * What ask_bot returns. The first line is what the chat's "Asked …" row reads (`replied:`), so
 * keep its shape.
 */
export const askReply = (asked: {
  bot: string;
  status: string;
  reply: string;
  error: string | null;
}): string => {
  switch (asked.status) {
    case "completed":
      return `${asked.bot} replied:\n\n${asked.reply || "(an empty reply)"}`;
    case "timeout":
      return `${asked.bot} didn't answer within 10 minutes (it may still be working, or waiting for the user to approve something in its chat). Its answer will show in its chat; carry on without it, or tell the user.`;
    case "interrupted":
      return `${asked.bot} was stopped before it answered${asked.reply ? `. What it had said:\n\n${asked.reply}` : "."}`;
    default:
      return `${asked.bot} couldn't answer: ${asked.error ?? "its turn failed"}.${asked.reply ? `\n\nWhat it had said:\n\n${asked.reply}` : ""}`;
  }
};

const format = (e: MemoryEntry) =>
  `[${e.id.slice(0, 8)}${e.botId === null ? ", shared" : ""}, ${new Date(e.updatedAt).toISOString().slice(0, 10)}] ${e.body}`;

/** request_secret: asks the gateway to show the card and waits for the user (up to 10 min). */
const requestSecret = async (
  botId: string,
  threadId: string,
  dataDir: string,
  gateway: string,
  args: any,
) => {
  if (!gateway) throw new Error("request_secret isn't available: the gateway address is unknown.");
  const token = NodeFS.readFileSync(NodePath.join(dataDir, "token"), "utf8").trim();
  const res = await fetch(`${gateway}/api/secrets/request`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      botId,
      threadId,
      label: String(args.label ?? ""),
      reason: String(args.reason ?? ""),
      fields: Array.isArray(args.fields) ? args.fields : [],
    }),
    signal: AbortSignal.timeout(11 * 60_000),
  });
  const body = (await res.json()) as {
    status?: string;
    files?: Record<string, string>;
    error?: string;
  };
  if (!res.ok || body.error) throw new Error(body.error ?? `HTTP ${res.status}`);
  if (body.status !== "provided")
    return body.status === "expired"
      ? "The user didn't answer within 10 minutes. Carry on without it, or ask again if it's still needed."
      : "The user declined. Carry on without it, or explain what you couldn't do.";
  const files = Object.entries(body.files ?? {})
    .map(([name, file]) => `${name}: ${file}`)
    .join("\n");
  return `The user provided it. Read each value only inside the command that needs it; never print it.\n${files}`;
};

export const runMemoryMcpServer = async (
  botId: string,
  dataDir: string,
  gateway = "",
  /** The chat it serves: cards it asks for show there. */
  threadId = "",
) => {
  const db = openMemoryDb(dataDir);
  /** Short ids (8 chars) are what the model sees; resolve them back to full ids. */
  const resolve = (id: string) => {
    const wanted = id.replace(/[[\]\s]/g, "").split(",")[0] ?? "";
    const match = listMemories(db, botId).filter((e) => e.id.startsWith(wanted));
    if (match.length === 1) return match[0]!.id;
    throw new Error(match.length ? `Ambiguous id ${id}.` : `No memory with id ${id}.`);
  };

  const call = async (name: string, args: any): Promise<string> => {
    switch (name) {
      case "show_card":
        return cardReply(parseCard(args));
      case "request_secret":
        return requestSecret(botId, threadId, dataDir, gateway, args);
      case "vault_list": {
        const items = (await callGateway(dataDir, gateway, "/api/vault", {
          botId,
          op: "list",
        })) as Array<{
          kind: string;
          name: string;
          url: string;
          username: string;
          autoUse: boolean;
        }>;
        if (!items.length)
          return "The vault is empty. If you need a credential, ask the user with request_secret (or to save it in Settings → Vault).";
        return items
          .map((i) =>
            i.kind === "login"
              ? `- ${i.name} (login${i.url ? `, ${i.url}` : ""}${i.username ? `, user ${i.username}` : ""})${i.autoUse ? "" : " — asks the user first"}`
              : `- ${i.name} (secret)${i.autoUse ? "" : " — asks the user first"}`,
          )
          .join("\n");
      }
      case "vault_use": {
        const name = String(args.name ?? "").trim();
        if (!name)
          throw new Error("Say which item: vault_use({ name }) with a name from vault_list.");
        const used = (await callGateway(
          dataDir,
          gateway,
          "/api/vault",
          { botId, threadId, op: "use", name },
          11 * 60_000,
        )) as {
          kind: string;
          name: string;
          url: string;
          username: string;
          files: Record<string, string>;
        };
        return [
          `Using vault item "${used.name}" (${used.kind}). Read each file only inside the command that needs it; never print the value.`,
          ...(used.kind === "login"
            ? [
                ...(used.url ? [`site: ${used.url}`] : []),
                ...(used.username ? [`username: ${used.username}`] : []),
              ]
            : []),
          ...Object.entries(used.files).map(([field, file]) => `${field} file: ${file}`),
        ].join("\n");
      }
      case "bots_list": {
        const bots = (await callGateway(dataDir, gateway, "/api/bots", {
          botId,
          op: "list",
        })) as Array<{
          name: string;
          avatar: { shape: string; color: string };
          about: string;
          provider: string;
          model: string | null;
          working: boolean;
        }>;
        if (!bots.length) return "The user has no other bots yet.";
        return bots
          .map(
            (b) =>
              `- ${b.name} (${b.avatar.color} ${b.avatar.shape}, ${b.provider}${b.model ? `, ${b.model}` : ""}${b.working ? ", busy" : ""})${b.about ? `: ${b.about}` : ""}`,
          )
          .join("\n");
      }
      case "react": {
        const emoji = String(args.emoji ?? "");
        const words = String(args.words ?? "");
        await callGateway(dataDir, gateway, "/api/bots", {
          botId,
          threadId,
          op: "react",
          emoji,
          words,
        });
        return `Reacted ${emoji}. They see it on their message.`;
      }
      case "bot_create": {
        const made = (await callGateway(
          dataDir,
          gateway,
          "/api/bots",
          { botId, threadId, op: "create", args },
          11 * 60_000,
        )) as { name: string; avatar: { shape: string; color: string }; runtimeMode: string };
        return `Created the bot ${JSON.stringify(made.name)}, a ${made.avatar.color} ${made.avatar.shape} (${made.runtimeMode}). The user finds it in their list; ask_bot reaches it.`;
      }
      case "ask_bot": {
        const asked = (await callGateway(
          dataDir,
          gateway,
          "/api/bots",
          {
            botId,
            threadId,
            op: "ask",
            name: String(args.name ?? ""),
            message: String(args.message ?? ""),
          },
          11 * 60_000,
        )) as { bot: string; status: string; reply: string; error: string | null };
        return askReply(asked);
      }
      case "group_chat_create":
      case "group_chat_list":
      case "group_chat_update":
      case "group_chat_post": {
        const op = name.slice("group_chat_".length);
        const value = (await callGateway(dataDir, gateway, "/api/groups", {
          botId,
          threadId,
          op,
          args,
        })) as any;
        const line = (g: { name: string; bots: string[]; purpose: string }) =>
          `"${g.name}" with ${g.bots.join(", ")}${g.purpose ? `: ${g.purpose}` : ""}`;
        // The chat's "Created group chat …" row reads the first line: keep its shape.
        switch (op) {
          case "list":
            return (value as any[]).length
              ? (value as any[]).map((g) => `- ${line(g)}`).join("\n")
              : "You're not in any group chat yet.";
          case "post":
            return `Posted in the group chat ${JSON.stringify(value.name)} (${value.id}).`;
          default:
            return `${op === "create" ? "Created" : "Updated"} the group chat ${JSON.stringify(value.name)} (${value.id}).\nIt has the user, ${value.bots.join(", ")}. The user finds it in their chat list.`;
        }
      }
      case "cron_create":
      case "cron_list":
      case "cron_update":
      case "cron_delete": {
        const op = name.slice(5);
        const value = (await callGateway(dataDir, gateway, "/api/crons", {
          botId,
          op,
          args,
        })) as any;
        if (op === "list")
          return (value as any[]).length
            ? (value as any[]).map(describeCron).join("\n")
            : "You have no crons.";
        if (op === "delete") return `Deleted the cron "${value.deleted}".`;
        return `${op === "create" ? "Created" : "Updated"}: ${describeCron(value)}`;
      }
      case "memory_save": {
        const { entry, duplicate } = saveMemory(
          db,
          botId,
          String(args.fact ?? ""),
          Boolean(args.shared),
        );
        return duplicate ? `Already remembered: ${format(entry)}` : `Remembered: ${format(entry)}`;
      }
      case "memory_search": {
        const hits = searchMemories(db, botId, String(args.query ?? ""));
        return hits.length ? hits.map(format).join("\n") : "Nothing in memory matches that.";
      }
      case "memory_list": {
        const all = listMemories(db, botId);
        return all.length ? all.map(format).join("\n") : "Memory is empty.";
      }
      case "memory_update":
        return `Updated: ${format(updateMemory(db, botId, resolve(String(args.id ?? "")), String(args.fact ?? "")))}`;
      case "memory_forget":
        return `Forgot: ${forgetMemory(db, botId, resolve(String(args.id ?? ""))).body}`;
      default:
        throw new Error(`Unknown tool ${name}`);
    }
  };

  const send = (msg: Record<string, unknown>) =>
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);

  const handle = (msg: any) => {
    const { id, method, params } = msg ?? {};
    if (id === undefined || id === null) return;
    switch (method) {
      case "initialize": {
        const requested = String(params?.protocolVersion ?? "");
        return send({
          id,
          result: {
            protocolVersion: PROTOCOL_VERSIONS.includes(requested)
              ? requested
              : PROTOCOL_VERSIONS[0],
            capabilities: { tools: {} },
            serverInfo: { name: MEMORY_SERVER_NAME, version: "0.1.0" },
          },
        });
      }
      case "ping":
        return send({ id, result: {} });
      case "tools/list":
        return send({
          id,
          result: {
            tools: ALL_TOOLS.map(({ name, description, inputSchema, readOnly }) => ({
              name,
              description,
              inputSchema,
              annotations: {
                readOnlyHint: readOnly,
                destructiveHint: false,
                idempotentHint: true,
              },
            })),
          },
        });
      case "tools/call":
        return void call(String(params?.name), params?.arguments ?? {}).then(
          (text) => send({ id, result: { content: [{ type: "text", text }] } }),
          (e: unknown) =>
            send({
              id,
              result: {
                content: [{ type: "text", text: String((e as Error)?.message ?? e) }],
                isError: true,
              },
            }),
        );
      default:
        return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  };

  const lines = NodeReadline.createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    try {
      handle(JSON.parse(line));
    } catch {
      // ignore malformed input
    }
  });
  await new Promise<void>((resolveClose) => lines.on("close", resolveClose));
  db.close();
};

/** How agents launch it: same node + entry as the running gateway, bound to one bot and chat. */
export const memoryCommand = (botId: string, threadId: string) => ({
  command: process.execPath,
  args: [
    ...process.execArgv.filter((a) => !a.startsWith("--watch")),
    process.argv[1] ?? "",
    "mcp-memory",
    "--bot",
    botId,
    "--thread",
    threadId,
    "--data-dir",
    process.env.OPEN_BOT_HOME ?? "",
    "--gateway",
    process.env.OPEN_BOT_GATEWAY_URL ?? "",
  ],
});
