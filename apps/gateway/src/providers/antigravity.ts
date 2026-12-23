import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";

import type {
  ApprovalDecision,
  Asks,
  ProviderStatus,
  ToolKind,
  ToolStatus,
} from "@open-bot/contracts";

import { attachmentNote, VISION_MIME } from "../attachments.ts";
import {
  type AgentAdapter,
  type AgentSession,
  summarize,
  instructionsWithMemory,
} from "./adapter.ts";
import { computerAsks, SERVER_NAME, selfCommand } from "../mcp/computerServer.ts";
import { MEMORY_SERVER_NAME, memoryCommand } from "../mcp/memoryServer.ts";
import { acpServers } from "../apps.ts";
import { JsonRpcPeer, methodNotFound } from "./jsonRpc.ts";
import { agentEnv, firstLine, run, which } from "./process.ts";

/**
 * Google Antigravity via `agy acp` — the Agent Client Protocol (JSON-RPC 2.0 over stdio).
 * This is a generic ACP client, so any other ACP agent (Gemini CLI,
 * codex-acp, claude-agent-acp, …) can be added by changing the command line.
 */
const toolKind = (kind: string | undefined): ToolKind => {
  switch (kind) {
    case "execute":
      return "command";
    case "edit":
    case "delete":
    case "move":
    case "read":
    case "search":
      return "file";
    case "fetch":
      return "web";
    default:
      return "other";
  }
};

/** What permission rules go by. A command's title can be cut short, so only the command itself does. */
const asksOf = (call: any): Asks | null => {
  const command = call?.rawInput?.command ?? call?.rawInput?.CommandLine;
  if (typeof command === "string") return { command };
  return toolKind(call?.kind) === "command" || !call?.title ? null : { tool: String(call.title) };
};

const toolStatus = (s: string | undefined): ToolStatus =>
  s === "completed" ? "completed" : s === "failed" ? "failed" : "running";

const contentText = (content: unknown): string | null => {
  if (!Array.isArray(content) || content.length === 0) return null;
  return content
    .map((c: any) => {
      if (c?.type === "content" && c.content?.type === "text") return c.content.text;
      if (c?.type === "diff") return `--- ${c.path}\n${c.newText ?? ""}`;
      if (c?.type === "terminal") return `[terminal ${c.terminalId}]`;
      return "";
    })
    .filter(Boolean)
    .join("\n");
};

const pickOption = (
  options: Array<{ optionId: string; kind: string }>,
  decision: ApprovalDecision,
) => {
  const want =
    decision === "allow"
      ? ["allow_once", "allow_always"]
      : decision === "allow-session"
        ? ["allow_always", "allow_once"]
        : ["reject_once", "reject_always"];
  for (const kind of want) {
    const o = options.find((x) => x.kind === kind);
    if (o) return o.optionId;
  }
  return null;
};

export const antigravityAdapter: AgentAdapter = {
  kind: "antigravity",
  label: "Antigravity",
  probe: async (): Promise<ProviderStatus> => {
    const base = { kind: "antigravity" as const, label: "Antigravity" };
    const bin = which("agy");
    if (!bin)
      return {
        ...base,
        installed: false,
        version: null,
        authenticated: false,
        detail: "agy not found on PATH",
        models: [],
      };
    const v = await run(bin, ["--version"]);
    const m = await run(bin, ["models"], { timeoutMs: 20_000 });
    const out = `${m.stdout}\n${m.stderr}`;
    if (/sign in/i.test(out)) {
      return {
        ...base,
        installed: true,
        version: firstLine(v.stdout) || null,
        authenticated: false,
        detail: "Not signed in — run `agy` once on the gateway host to sign in with Google",
        models: [],
      };
    }
    const models = m.stdout
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !/^fetching/i.test(l) && !/^available/i.test(l))
      .map((l) => l.replace(/^[-*•]\s*/, "").split(/\s+/)[0]!)
      .filter(Boolean)
      .map((id, i) => ({ id, label: id, isDefault: i === 0 }));
    return {
      ...base,
      installed: true,
      version: firstLine(v.stdout) || null,
      authenticated: true,
      detail: "Google account",
      models,
    };
  },

  start: async ({
    bot,
    threadId,
    resumeSessionId,
    hooks,
    memoryPreamble,
    apps,
  }): Promise<AgentSession> => {
    const abort = new AbortController();
    let sessionId = "";
    let replaying = false;
    let turnId = "";
    let msgItem: { id: string; text: string } | null = null;
    let thoughtItem: { id: string; text: string } | null = null;
    const tools = new Map<
      string,
      { title: string; kind: ToolKind; input: string; output: string | null; status: ToolStatus }
    >();

    const flushText = () => {
      if (msgItem && msgItem.text)
        hooks.emit({ _tag: "AssistantMessage", itemId: msgItem.id, text: msgItem.text });
      if (thoughtItem && thoughtItem.text)
        hooks.emit({ _tag: "Reasoning", itemId: thoughtItem.id, text: thoughtItem.text });
      msgItem = null;
      thoughtItem = null;
    };

    const onUpdate = (u: any) => {
      if (replaying) return; // history replay from session/load: already in our own event log
      switch (u.sessionUpdate) {
        case "agent_message_chunk": {
          const text = u.content?.type === "text" ? u.content.text : "";
          if (!text) return;
          msgItem ??= { id: `${turnId}:${NodeCrypto.randomUUID()}`, text: "" };
          msgItem.text += text;
          hooks.emit({ _tag: "AssistantDelta", itemId: msgItem.id, text });
          return;
        }
        case "agent_thought_chunk": {
          const text = u.content?.type === "text" ? u.content.text : "";
          thoughtItem ??= { id: `${turnId}:${NodeCrypto.randomUUID()}`, text: "" };
          thoughtItem.text += text;
          return;
        }
        case "tool_call":
        case "tool_call_update": {
          if (u.sessionUpdate === "tool_call") flushText();
          const prev = tools.get(u.toolCallId);
          const next = {
            title: u.title ?? prev?.title ?? "Tool",
            kind: u.kind ? toolKind(u.kind) : (prev?.kind ?? "other"),
            input: u.rawInput !== undefined ? summarize(u.rawInput, 1500) : (prev?.input ?? ""),
            output:
              contentText(u.content) ??
              (u.rawOutput !== undefined ? summarize(u.rawOutput) : (prev?.output ?? null)),
            status: u.status ? toolStatus(u.status) : (prev?.status ?? "running"),
          };
          tools.set(u.toolCallId, next);
          hooks.emit({ _tag: "ToolCall", itemId: u.toolCallId, ...next });
          return;
        }
        default:
          return;
      }
    };

    const peer = new JsonRpcPeer({
      command: which("agy") ?? "agy",
      args: ["acp"],
      cwd: bot.cwd,
      env: agentEnv(),
      jsonrpc2: true,
      onExit: (code, tail) => {
        abort.abort();
        hooks.onExit(
          code === 0
            ? null
            : `agy acp exited (${code}): ${firstLine(tail.split("\n").slice(-3).join("\n"))}`,
        );
      },
      onNotification: (method, params) => {
        if (method === "session/update") onUpdate(params.update);
      },
      onRequest: async (method, params: any) => {
        if (method !== "session/request_permission") throw methodNotFound(method);
        const options = params.options ?? [];
        let decision: ApprovalDecision;
        const isMemoryTool =
          /\b(memory_(save|search|list|update|forget)|vault_(list|use))\b|open[-_]memory/.test(
            `${params.toolCall?.title ?? ""} ${JSON.stringify(params.toolCall?.rawInput ?? "")}`,
          );
        // A bot's own desktop is its computer: it acts there without asking.
        const isOwnComputer =
          !computerAsks(bot) &&
          /\bcomputer_[a-z_]+\b|open[-_]computer/.test(
            `${params.toolCall?.title ?? ""} ${JSON.stringify(params.toolCall?.rawInput ?? "")}`,
          );
        if (bot.runtimeMode === "full-access" || isMemoryTool || isOwnComputer) decision = "allow";
        else if (
          bot.runtimeMode === "auto-accept-edits" &&
          toolKind(params.toolCall?.kind) === "file"
        )
          decision = "allow";
        else
          decision = await hooks.requestApproval(
            {
              kind: toolKind(params.toolCall?.kind),
              title: params.toolCall?.title ?? "Allow tool call",
              detail:
                params.toolCall?.rawInput !== undefined
                  ? summarize(params.toolCall.rawInput, 2000)
                  : "",
              asks: asksOf(params.toolCall),
            },
            abort.signal,
          );
        const optionId = pickOption(options, decision);
        return optionId
          ? { outcome: { outcome: "selected", optionId } }
          : { outcome: { outcome: "cancelled" } };
      },
    });

    const init = await peer.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "open-bot", version: "0.1.0" },
    });

    const mcpServers = [
      ...acpServers(apps),
      { name: MEMORY_SERVER_NAME, ...memoryCommand(bot.id, threadId), env: [] },
      ...(bot.computerUse ? [{ name: SERVER_NAME, ...selfCommand(bot), env: [] }] : []),
    ];
    const supportsImages = Boolean(init?.agentCapabilities?.promptCapabilities?.image);
    let sessionInfo: any = null;
    if (resumeSessionId && init?.agentCapabilities?.loadSession) {
      replaying = true;
      sessionInfo = await peer
        .request("session/load", { sessionId: resumeSessionId, cwd: bot.cwd, mcpServers })
        .catch(() => null);
      replaying = false;
      if (sessionInfo !== null) sessionId = resumeSessionId;
    }
    if (!sessionId) {
      sessionInfo = await peer.request("session/new", { cwd: bot.cwd, mcpServers });
      sessionId = sessionInfo.sessionId;
    }
    hooks.setProviderSessionId(sessionId);

    // Model selection via ACP session config options (best effort; agents differ).
    if (bot.model) {
      const opt = (sessionInfo?.configOptions ?? []).find(
        (o: any) => o.category === "model" || o.id === "model",
      );
      if (opt)
        await peer
          .request("session/set_config_option", { sessionId, configId: opt.id, value: bot.model })
          .catch(() => undefined);
      else
        await peer
          .request("session/set_model", { sessionId, modelId: bot.model })
          .catch(() => undefined);
    }

    const resumed = sessionId === resumeSessionId;
    let firstTurn = !resumed;
    return {
      resumed,
      sendTurn: async (text, files) => {
        turnId = NodeCrypto.randomUUID();
        msgItem = null;
        thoughtItem = null;
        hooks.emit({ _tag: "TurnStarted", turnId });
        const preamble = instructionsWithMemory(bot.instructions, memoryPreamble);
        const prompt = firstTurn && preamble ? `${preamble}\n\n---\n\n${text}` : text;
        firstTurn = false;
        try {
          const res = await peer.request("session/prompt", {
            sessionId,
            prompt: [
              { type: "text", text: `${prompt}${attachmentNote(files)}` },
              ...(supportsImages
                ? files
                    .filter((f) => VISION_MIME.has(f.mimeType))
                    .map((f) => ({
                      type: "image",
                      mimeType: f.mimeType,
                      data: NodeFS.readFileSync(f.path).toString("base64"),
                    }))
                : []),
            ],
          });
          flushText();
          const stop = res?.stopReason;
          hooks.emit({
            _tag: "TurnFinished",
            turnId,
            status:
              stop === "cancelled" ? "interrupted" : stop === "refusal" ? "failed" : "completed",
            error:
              stop === "refusal"
                ? "The agent refused"
                : stop === "max_tokens"
                  ? "Hit max tokens"
                  : null,
          });
        } catch (e) {
          flushText();
          hooks.emit({
            _tag: "TurnFinished",
            turnId,
            status: "failed",
            error: (e as Error).message,
          });
        }
      },
      interrupt: async () => {
        try {
          peer.notify("session/cancel", { sessionId });
        } catch {
          // already gone
        }
      },
      close: async () => peer.kill(),
    };
  },
};
