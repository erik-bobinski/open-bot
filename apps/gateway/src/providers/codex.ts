import type {
  AgentUsage,
  ApprovalDecision,
  Asks,
  ProviderStatus,
  ToolStatus,
} from "@open-bot/contracts";

import {
  type AgentAdapter,
  type AgentHooks,
  type AgentSession,
  type StartOptions,
  summarize,
  instructionsWithMemory,
} from "./adapter.ts";
import { attachmentNote, type SavedAttachment, VISION_MIME } from "../attachments.ts";
import { computerAsks, SERVER_NAME, selfCommand } from "../mcp/computerServer.ts";
import { MEMORY_SERVER_NAME, memoryCommand } from "../mcp/memoryServer.ts";
import { codexServers } from "../apps.ts";
import { JsonRpcPeer, methodNotFound } from "./jsonRpc.ts";
import { agentEnv, firstLine, run, which } from "./process.ts";

/**
 * Codex via `codex app-server` (JSON-RPC over stdio, the same protocol the Codex IDE extension
 * and T3 Code use). Reuses the ChatGPT login in ~/.codex — no API key.
 */
const CLIENT_INFO = { name: "open_bot", title: "Open Bot", version: "0.1.0" };

const policyFor = (mode: StartOptions["bot"]["runtimeMode"]) => {
  switch (mode) {
    case "full-access":
      return { approvalPolicy: "never", sandbox: "danger-full-access" } as const;
    case "auto-accept-edits":
      return { approvalPolicy: "on-request", sandbox: "workspace-write" } as const;
    default:
      return { approvalPolicy: "untrusted", sandbox: "workspace-write" } as const;
  }
};

/**
 * How long app-server gets to answer a setup step or accept a turn. Without a bound, one request it
 * never answers (it happens: see `thread/resume` below) leaves the chat "busy" forever, with every
 * new message queued behind it and nothing shown.
 */
const ANSWER_TIMEOUT_MS = 60_000;

class CodexTimeout extends Error {}

const answered = <T>(what: string, request: Promise<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new CodexTimeout(`Codex didn't answer ${what} within ${ANSWER_TIMEOUT_MS / 1000}s.`),
        ),
      ANSWER_TIMEOUT_MS,
    );
    request.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

const toolStatus = (s: string | undefined): ToolStatus =>
  s === "completed" ? "completed" : s === "failed" || s === "declined" ? "failed" : "running";

const decisionFor = (d: ApprovalDecision) =>
  d === "allow" ? "accept" : d === "allow-session" ? "acceptForSession" : "decline";

const legacyDecisionFor = (d: ApprovalDecision) =>
  d === "allow" ? "approved" : d === "allow-session" ? "approved_for_session" : "denied";

const startPeer = (
  hooks: AgentHooks | null,
  cwd: string | undefined,
  onTurnDone: (() => void) | null,
  /** The bot's own desktop: its computer tools don't ask. */
  ownComputer = false,
) => {
  const abort = new AbortController();
  const peer: JsonRpcPeer = new JsonRpcPeer({
    command: which("codex") ?? "codex",
    args: ["app-server"],
    ...(cwd ? { cwd } : {}),
    env: agentEnv(),
    jsonrpc2: false,
    onExit: (code, tail) => {
      abort.abort();
      hooks?.onExit(
        code === 0
          ? null
          : `codex app-server exited (${code}): ${firstLine(tail.split("\n").slice(-3).join("\n"))}`,
      );
    },
    onNotification: (method, params) => {
      if (!hooks) return;
      mapNotification(hooks, method, params, onTurnDone);
    },
    onRequest: async (method, params: any) => {
      if (!hooks) throw methodNotFound(method);
      switch (method) {
        case "item/commandExecution/requestApproval": {
          const detail = [
            params.command && `$ ${params.command}`,
            params.cwd && `in ${params.cwd}`,
            params.reason,
          ]
            .filter(Boolean)
            .join("\n");
          const d = await hooks.requestApproval(
            {
              kind: "command",
              title: "Run a command",
              detail,
              asks: params.command ? { command: String(params.command) } : null,
            },
            abort.signal,
          );
          return { decision: decisionFor(d) };
        }
        case "item/fileChange/requestApproval": {
          const detail = [
            params.reason,
            params.grantRoot && `write access under ${params.grantRoot}`,
          ]
            .filter(Boolean)
            .join("\n");
          const d = await hooks.requestApproval(
            {
              kind: "file",
              title: "Apply file changes",
              detail: detail || "Edit files",
              asks: params.grantRoot
                ? { tool: "Write under", target: String(params.grantRoot) }
                : { tool: "Apply file changes" },
            },
            abort.signal,
          );
          return { decision: decisionFor(d) };
        }
        case "mcpServer/elicitation/request": {
          // Memory tools are pre-approved: bots save on their own.
          const server = String(params.serverName ?? "").replace(/-/g, "_");
          if (server === "open_memory") return { action: "accept", content: {}, _meta: null };
          // A bot's own desktop is its computer: it acts there without asking.
          if (server === SERVER_NAME.replace(/-/g, "_") && ownComputer)
            return { action: "accept", content: {}, _meta: null };
          // Codex asks this before MCP tool calls (e.g. computer_click). Only plain yes/no forms
          // can be answered from an approval card; anything needing typed input is declined.
          const schema = params.requestedSchema ?? {};
          const needsInput =
            params.mode === "url" || Object.keys(schema.properties ?? {}).length > 0;
          if (needsInput) return { action: "decline", content: null, _meta: null };
          const d = await hooks.requestApproval(
            {
              kind: "mcp",
              title: `Allow ${params.serverName ?? "MCP"} tool`,
              detail: String(params.message ?? ""),
              asks: params.message ? { tool: String(params.message) } : null,
            },
            abort.signal,
          );
          return d === "deny"
            ? { action: "decline", content: null, _meta: null }
            : { action: "accept", content: {}, _meta: null };
        }
        case "execCommandApproval": {
          const d = await hooks.requestApproval(
            {
              kind: "command",
              title: "Run a command",
              detail: summarize(params.command),
              asks: commandOf(params.command),
            },
            abort.signal,
          );
          return { decision: legacyDecisionFor(d) };
        }
        case "applyPatchApproval": {
          const d = await hooks.requestApproval(
            {
              kind: "file",
              title: "Apply a patch",
              detail: summarize(Object.keys(params.fileChanges ?? {})),
              asks: { tool: "Apply a patch" },
            },
            abort.signal,
          );
          return { decision: legacyDecisionFor(d) };
        }
        default:
          throw methodNotFound(method);
      }
    },
  });
  return { peer, abort };
};

/** An older Codex gives a command as its words. Null when they don't read back as one line. */
const commandOf = (words: unknown): Asks | null => {
  if (!Array.isArray(words)) return null;
  const [shell, flag, script] = words;
  if (words.length === 3 && /^(\/usr)?(\/bin\/)?(ba|z)?sh$/.test(shell) && /^-l?c$/.test(flag))
    return { command: String(script) };
  return words.every((word) => /^[\w@%+=:,./-]+$/.test(word)) ? { command: words.join(" ") } : null;
};

/** MCP tool results: keep text, replace images (screenshots) with a placeholder. */
const mcpResultText = (result: any): string => {
  const content = Array.isArray(result?.content) ? result.content : null;
  if (!content) return summarize(result);
  return summarize(
    content.map((c: any) => (c?.type === "text" ? c.text : `[${c?.type ?? "content"}]`)).join("\n"),
  );
};

const mapNotification = (
  hooks: AgentHooks,
  method: string,
  params: any,
  onTurnDone: (() => void) | null,
) => {
  switch (method) {
    case "turn/started":
      hooks.emit({ _tag: "TurnStarted", turnId: params.turn.id });
      return;
    case "turn/completed": {
      const turn = params.turn;
      hooks.emit({
        _tag: "TurnFinished",
        turnId: turn.id,
        status:
          turn.status === "interrupted"
            ? "interrupted"
            : turn.status === "failed"
              ? "failed"
              : "completed",
        error: turn.error?.message ?? null,
      });
      onTurnDone?.();
      return;
    }
    case "item/agentMessage/delta":
      hooks.emit({ _tag: "AssistantDelta", itemId: params.itemId, text: params.delta });
      return;
    case "error":
      if (!params.willRetry)
        hooks.emit({
          _tag: "Notice",
          level: "error",
          text: params.error?.message ?? "Codex error",
        });
      return;
    case "item/started":
    case "item/completed": {
      const item = params.item;
      const done = method === "item/completed";
      switch (item.type) {
        case "agentMessage":
          if (done) hooks.emit({ _tag: "AssistantMessage", itemId: item.id, text: item.text });
          return;
        case "reasoning": {
          const text = [...(item.summary ?? [])].join("\n").trim();
          if (done && text) hooks.emit({ _tag: "Reasoning", itemId: item.id, text });
          return;
        }
        case "commandExecution":
          hooks.emit({
            _tag: "ToolCall",
            itemId: item.id,
            kind: "command",
            title: "Run command",
            input: item.command,
            status: toolStatus(item.status),
            output: item.aggregatedOutput ? summarize(item.aggregatedOutput) : null,
          });
          return;
        case "fileChange":
          hooks.emit({
            _tag: "ToolCall",
            itemId: item.id,
            kind: "file",
            title: `Edit ${item.changes?.length ?? 0} file(s)`,
            input: (item.changes ?? [])
              .map((c: any) => `${c.kind?.type ?? c.kind ?? ""} ${c.path}`.trim())
              .join("\n"),
            status: toolStatus(item.status),
            output: done
              ? summarize((item.changes ?? []).map((c: any) => c.diff).join("\n"))
              : null,
          });
          return;
        case "mcpToolCall":
          hooks.emit({
            _tag: "ToolCall",
            itemId: item.id,
            kind: "mcp",
            title: `${item.server}.${item.tool}`,
            input: summarize(item.arguments ?? {}),
            status: toolStatus(item.status),
            output: item.error
              ? summarize(item.error)
              : item.result
                ? mcpResultText(item.result)
                : null,
          });
          return;
        case "webSearch":
          hooks.emit({
            _tag: "ToolCall",
            itemId: item.id,
            kind: "web",
            title: "Web search",
            input: item.query ?? "",
            status: done ? "completed" : "running",
            output: null,
          });
          return;
        default:
          return;
      }
    }
    default:
      return;
  }
};

/**
 * The picker's list: visible models, with "Default" being the model the user's Codex config
 * names when it names one (that's what a bot without a model runs), else Codex's own default.
 */
export const codexModels = (
  listed: ReadonlyArray<{
    id: string;
    displayName?: string;
    hidden?: boolean;
    isDefault?: boolean;
  }>,
  configured: unknown,
): Array<{ id: string; label: string; isDefault: boolean }> => {
  const pinned = typeof configured === "string" && configured.trim() ? configured.trim() : null;
  const visible = listed
    .filter((m) => !m.hidden || m.id === pinned)
    .map((m) => ({
      id: m.id,
      label: m.displayName ?? m.id,
      isDefault: pinned ? m.id === pinned : Boolean(m.isDefault),
    }));
  if (pinned && !visible.some((m) => m.id === pinned))
    visible.unshift({ id: pinned, label: pinned, isDefault: true });
  return visible;
};

const WINDOW_LABEL = (mins: number | null | undefined) =>
  !mins
    ? "Limit"
    : mins % 10080 === 0
      ? "Weekly limit"
      : mins % 1440 === 0
        ? `${mins / 1440}-day limit`
        : mins % 60 === 0
          ? `${mins / 60}-hour limit`
          : `${mins}-minute limit`;

export const codexAdapter: AgentAdapter = {
  kind: "codex",
  label: "Codex",
  usage: async (): Promise<AgentUsage> => {
    const base = { kind: "codex" as const, label: "Codex" };
    if (!which("codex"))
      return { ...base, plan: null, windows: [], daily: [], note: "Codex isn't installed." };
    const { peer } = startPeer(null, undefined, null);
    try {
      await peer.request("initialize", {
        clientInfo: CLIENT_INFO,
        capabilities: { experimentalApi: false },
      });
      peer.notify("initialized");
      const limits = await peer.request("account/rateLimits/read").catch(() => null);
      const usage = await peer.request("account/usage/read").catch(() => null);
      const rl = limits?.rateLimits;
      const windows = [rl?.primary, rl?.secondary]
        .filter((w: any) => w && typeof w.usedPercent === "number")
        .map((w: any) => ({
          label: WINDOW_LABEL(w.windowDurationMins),
          usedPercent: w.usedPercent,
          resetsAt: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : null,
        }));
      const daily = (
        (usage?.dailyUsageBuckets ?? []) as Array<{ startDate: string; tokens: number }>
      )
        .slice(-30)
        .map((b) => ({ date: String(b.startDate), tokens: Number(b.tokens) || 0 }));
      return {
        ...base,
        plan: rl?.planType ?? null,
        windows,
        daily,
        note: rl ? null : "Codex didn't report limits (signed in?).",
      };
    } catch (e) {
      return { ...base, plan: null, windows: [], daily: [], note: (e as Error).message };
    } finally {
      peer.kill();
    }
  },
  probe: async (): Promise<ProviderStatus> => {
    const base = { kind: "codex" as const, label: "Codex" };
    const bin = which("codex");
    if (!bin)
      return {
        ...base,
        installed: false,
        version: null,
        authenticated: false,
        detail: "codex not found on PATH",
        models: [],
      };
    const v = await run(bin, ["--version"]);
    const version = firstLine(v.stdout) || null;
    const { peer } = startPeer(null, undefined, null);
    try {
      await peer.request("initialize", {
        clientInfo: CLIENT_INFO,
        capabilities: { experimentalApi: false },
      });
      peer.notify("initialized");
      const account = await peer.request("account/read", { refreshToken: false });
      const models = await peer.request("model/list", { limit: 50 }).catch(() => ({ data: [] }));
      // A bot on "Default" runs whatever ~/.codex/config.toml names; model/list's isDefault is
      // Codex's built-in default and ignores it, so it can't label what Default really runs.
      const config = await peer.request("config/read", {}).catch(() => null);
      const acct = account?.account;
      return {
        ...base,
        installed: true,
        version,
        authenticated: Boolean(acct),
        detail: acct
          ? `ChatGPT ${acct.planType ?? ""} plan`.replace(/\s+/g, " ")
          : "Not logged in — run `codex login` on the gateway host",
        models: codexModels(models.data ?? [], config?.config?.model),
      };
    } catch (e) {
      return {
        ...base,
        installed: true,
        version,
        authenticated: null,
        detail: `probe failed: ${(e as Error).message}`,
        models: [],
      };
    } finally {
      peer.kill();
    }
  },

  start: async ({
    bot,
    threadId,
    resumeSessionId,
    hooks,
    memoryPreamble,
    apps,
  }): Promise<AgentSession> => {
    let turnDone: (() => void) | null = null;
    const { peer } = startPeer(
      hooks,
      bot.cwd,
      () => {
        turnDone?.();
        turnDone = null;
      },
      bot.computerUse && !computerAsks(bot),
    );
    try {
      return await startOn(
        peer,
        { bot, threadId, resumeSessionId, hooks, memoryPreamble, apps },
        (done) => {
          turnDone = done;
        },
      );
    } catch (error) {
      // Don't leave a half-started (or wedged) app-server running behind a failed start.
      peer.kill();
      throw error;
    }
  },
};

async function startOn(
  peer: JsonRpcPeer,
  { bot, threadId: chatId, resumeSessionId, hooks, memoryPreamble, apps }: StartOptions,
  onTurnDone: (done: (() => void) | null) => void,
): Promise<AgentSession> {
  await answered(
    "initialize",
    peer.request("initialize", {
      clientInfo: CLIENT_INFO,
      capabilities: { experimentalApi: false },
    }),
  );
  peer.notify("initialized");

  const policy = policyFor(bot.runtimeMode);
  const computer = selfCommand(bot);
  const memory = memoryCommand(bot.id, chatId);
  const memoryKey = MEMORY_SERVER_NAME.replace(/-/g, "_");
  const config = {
    ...codexServers(apps),
    [`mcp_servers.${memoryKey}.command`]: memory.command,
    [`mcp_servers.${memoryKey}.args`]: memory.args,
    // Codex gives an MCP tool 60 s by default; ask_bot, vault_use and request_secret wait for
    // another bot or the user for up to 10 minutes.
    [`mcp_servers.${memoryKey}.tool_timeout_sec`]: 11 * 60,
    ...(bot.computerUse
      ? {
          [`mcp_servers.${SERVER_NAME.replace(/-/g, "_")}.command`]: computer.command,
          [`mcp_servers.${SERVER_NAME.replace(/-/g, "_")}.args`]: computer.args,
        }
      : {}),
  };
  const developerInstructions = instructionsWithMemory(bot.instructions, memoryPreamble) || null;
  let threadId: string | null = null;
  let resumed = false;
  if (resumeSessionId) {
    const found = await answered(
      "resuming the chat",
      peer.request("thread/resume", {
        threadId: resumeSessionId,
        cwd: bot.cwd,
        ...policy,
        model: bot.model,
        config,
        developerInstructions,
        // We only need the thread id back, not its history, and asking for the history is what
        // hangs: Codex 0.172 never answered thread/resume (or thread/fork) for a long chat
        // unless the turns were left out, so every resumed Codex chat went silent.
        excludeTurns: true,
      }),
    ).catch((error: unknown) => {
      // A wedged app-server is a failure; anything else (unknown or already-open thread) just
      // means starting a new one.
      if (error instanceof CodexTimeout) throw error;
      return null;
    });
    threadId = found?.thread?.id ?? null;
    resumed = threadId !== null;
  }
  if (!threadId) {
    const started = await answered(
      "starting a chat",
      peer.request("thread/start", {
        cwd: bot.cwd,
        model: bot.model,
        ...policy,
        config,
        developerInstructions,
      }),
    );
    threadId = started.thread.id as string;
  }
  hooks.setProviderSessionId(threadId);

  let currentTurnId: string | null = null;
  /** A message for Codex: the text (listing attached files) and any images, which it reads itself. */
  const codexInput = (text: string, files: ReadonlyArray<SavedAttachment>) => [
    { type: "text", text: `${text}${attachmentNote(files)}`, text_elements: [] },
    ...files
      .filter((f) => VISION_MIME.has(f.mimeType))
      .map((f) => ({ type: "localImage", path: f.path })),
  ];
  return {
    resumed,
    sendTurn: async (text, files) => {
      const finished = new Promise<void>((resolve) => {
        onTurnDone(resolve);
      });
      const res = await answered(
        "the message",
        peer.request("turn/start", {
          threadId,
          // Codex's highest level is xhigh.
          ...(bot.reasoningEffort
            ? { effort: bot.reasoningEffort === "max" ? "xhigh" : bot.reasoningEffort }
            : {}),
          input: codexInput(text, files),
        }),
      ).catch((error: unknown) => {
        // It stopped answering: end this app-server so the next message starts a fresh one.
        if (error instanceof CodexTimeout) peer.kill();
        throw error;
      });
      currentTurnId = res?.turn?.id ?? null;
      await Promise.race([
        finished,
        new Promise<void>((_, reject) => {
          const check = setInterval(() => {
            if (!peer.isAlive) {
              clearInterval(check);
              reject(new Error("codex app-server exited mid-turn"));
            }
          }, 1000);
          void finished.finally(() => clearInterval(check));
        }),
      ]);
      currentTurnId = null;
    },
    // Codex's own steering: the message joins the running turn.
    steer: async (text, files) => {
      if (!currentTurnId) throw new Error("no turn running");
      await answered(
        "the message",
        peer.request("turn/steer", {
          threadId,
          expectedTurnId: currentTurnId,
          input: codexInput(text, files),
        }),
      );
    },
    interrupt: async () => {
      if (currentTurnId)
        await peer
          .request("turn/interrupt", { threadId, turnId: currentTurnId })
          .catch(() => undefined);
    },
    close: async () => peer.kill(),
  };
}
