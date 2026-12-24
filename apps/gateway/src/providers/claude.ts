import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  type CanUseTool,
  type ModelInfo,
  type PermissionMode,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  query,
} from "@anthropic-ai/claude-agent-sdk";
import type {
  AgentUsage,
  Asks,
  ProviderModel,
  ProviderStatus,
  ToolKind,
} from "@open-bot/contracts";

import { attachmentNote, type SavedAttachment, VISION_MIME } from "../attachments.ts";
import {
  type AgentAdapter,
  type AgentSession,
  summarize,
  instructionsWithMemory,
} from "./adapter.ts";
import {
  ALL_TOOL_IDS,
  computerAsks,
  READ_ONLY_TOOL_IDS,
  SERVER_NAME,
  selfCommand,
} from "../mcp/computerServer.ts";
import { MEMORY_SERVER_NAME, MEMORY_TOOL_IDS, memoryCommand } from "../mcp/memoryServer.ts";
import { claudeServers } from "../apps.ts";
import { printedWindows, reportedWindows } from "./claudeUsage.ts";
import { agentEnv, firstLine, run, which } from "./process.ts";

/**
 * Claude Code via the Agent SDK, pointed at the host's own `claude` binary so it uses the
 * claude.ai subscription login in ~/.claude (or OPEN_BOT_CLAUDE_CONFIG_DIR).
 * One long-lived `query()` per thread with streaming input = multi-turn session.
 */
const permissionModeFor = (mode: string): PermissionMode =>
  mode === "full-access"
    ? "bypassPermissions"
    : mode === "auto-accept-edits"
      ? "acceptEdits"
      : "default";

const toolKind = (name: string): ToolKind => {
  if (name === "Bash" || name === "BashOutput" || name === "KillShell") return "command";
  if (["Edit", "MultiEdit", "Write", "NotebookEdit", "Read", "Glob", "Grep"].includes(name))
    return "file";
  if (name === "WebFetch" || name === "WebSearch") return "web";
  if (name === "Task" || name === "Agent") return "agent";
  if (name.startsWith("mcp__")) return "mcp";
  return "other";
};

const toolInputSummary = (name: string, input: Record<string, unknown>): string => {
  if (name === "Bash" && typeof input.command === "string") return input.command;
  if (typeof input.file_path === "string") return input.file_path;
  if (typeof input.pattern === "string") return input.pattern;
  if (typeof input.url === "string") return input.url;
  if (typeof input.query === "string") return input.query;
  if (typeof input.description === "string") return input.description;
  return summarize(input, 1500);
};

/** What permission rules go by. */
const asksOf = (tool: string, input: Record<string, unknown>): Asks | null => {
  if (tool === "Bash") return typeof input.command === "string" ? { command: input.command } : null;
  const file = input.file_path ?? input.notebook_path;
  // Normalized, so a rule for `notes/*` isn't one for `notes/../../.ssh/config`.
  if (typeof file === "string") return { tool, target: NodePath.normalize(file) };
  return typeof input.url === "string" ? { tool, target: input.url } : { tool };
};

const toolResultText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content
      .map((c: any) => (c?.type === "text" ? c.text : `[${c?.type ?? "content"}]`))
      .join("\n");
  return summarize(content);
};

/** Images and PDFs go to Claude inline (vision / document blocks); everything is listed by path. */
const claudeContent = (text: string, files: ReadonlyArray<SavedAttachment>): Array<any> => {
  const blocks: Array<any> = [];
  for (const f of files) {
    if (VISION_MIME.has(f.mimeType)) {
      blocks.push({
        type: "image",
        source: {
          type: "base64",
          media_type: f.mimeType,
          data: NodeFS.readFileSync(f.path).toString("base64"),
        },
      });
    } else if (f.mimeType === "application/pdf") {
      blocks.push({
        type: "document",
        title: f.name,
        source: {
          type: "base64",
          media_type: "application/pdf",
          data: NodeFS.readFileSync(f.path).toString("base64"),
        },
      });
    }
  }
  blocks.push({
    type: "text",
    text: `${text}${attachmentNote(files)}`.trim() || "(see attachments)",
  });
  return blocks;
};

/** A tiny push-based AsyncIterable for the SDK's streaming-input mode. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: Array<SDKUserMessage> = [];
  private waiter: ((r: IteratorResult<SDKUserMessage>) => void) | null = null;
  private closed = false;
  /** `next`: fold into the running turn at its next step (steering); verified to keep one turn. */
  push(content: SDKUserMessage["message"]["content"], priority?: "next") {
    const msg: SDKUserMessage = {
      type: "user",
      message: { role: "user", content },
      parent_tool_use_id: null,
      ...(priority ? { priority } : {}),
    };
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w({ value: msg, done: false });
    } else this.items.push(msg);
  }
  close() {
    this.closed = true;
    this.waiter?.({ value: undefined, done: true });
    this.waiter = null;
  }
  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.waiter = resolve;
        });
      },
    };
  }
}

/** "claude-opus-5-6" → "Claude Opus 5.6"; null for an id that isn't a family and a version. */
export const claudeLabel = (id: string): string | null => {
  const m = /^claude-([a-z]+)-(\d+(?:-\d{1,2})*)(?:-\d{8})?$/.exec(id);
  return m
    ? `Claude ${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]!.replaceAll("-", ".")}`
    : null;
};

/**
 * The picker's list, from what Claude Code offers this login. Its rows are aliases ("opus"); bots
 * get the exact model each stands for now, so a bot stays on the model it was given while
 * "Default" follows Claude Code's own default.
 */
export const claudeModels = (
  rows: ReadonlyArray<Pick<ModelInfo, "value" | "resolvedModel" | "displayName">>,
): ReadonlyArray<ProviderModel> => {
  const idOf = (row: (typeof rows)[number]) =>
    (row.resolvedModel ?? row.value).replace(/\[[^\]]*\]$/, "");
  const fallback = rows.find((r) => r.value === "default");
  const defaultId = fallback ? idOf(fallback) : undefined;
  const models = new Map<string, ProviderModel>();
  // The default's own row last: its name is "Default", so any other row for the model wins.
  for (const row of [...rows.filter((r) => r !== fallback), ...(fallback ? [fallback] : [])]) {
    const id = idOf(row);
    if (id === "default" || models.has(id)) continue;
    models.set(id, { id, label: claudeLabel(id) ?? row.displayName, isDefault: id === defaultId });
  }
  return [...models.values()].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
};

/** Asks Claude Code something about itself. Starts it without a prompt, so it costs no usage. */
const askClaude = async <A>(bin: string, ask: (q: Query) => Promise<A>): Promise<A> => {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15_000);
  const idle = new InputQueue();
  try {
    const q = query({
      prompt: idle,
      options: {
        cwd: NodeOS.tmpdir(),
        env: agentEnv(),
        pathToClaudeCodeExecutable: bin,
        abortController: abort,
        settingSources: [],
        persistSession: false,
      },
    });
    return await ask(q);
  } finally {
    clearTimeout(timer);
    idle.close();
    abort.abort();
  }
};

const listModels = (bin: string): Promise<ReadonlyArray<ProviderModel>> =>
  askClaude(bin, async (q) => claudeModels(await q.supportedModels()));

const claudeUsage = async (): Promise<AgentUsage> => {
  const base = { kind: "claude" as const, label: "Claude", plan: null, windows: [], daily: [] };
  const program = process.env.OPEN_BOT_CLAUDE_USAGE;
  if (program) {
    const { code, stdout } = await run(program, [], { timeoutMs: 15_000 });
    const windows = code === 0 ? printedWindows(stdout) : null;
    return windows
      ? { ...base, windows, note: null }
      : { ...base, note: `OPEN_BOT_CLAUDE_USAGE (${program}) didn't print any limits.` };
  }
  const bin = which("claude");
  if (!bin) return { ...base, note: "Claude isn't installed." };
  // Its name says it may change: without it there are no limits to show, and nothing else breaks.
  const usage = await askClaude(bin, async (q) =>
    q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
  ).catch(() => null);
  const windows = reportedWindows(usage?.rate_limits);
  if (windows.length)
    return { ...base, plan: usage?.subscription_type ?? null, windows, note: null };
  return {
    ...base,
    note: agentEnv().ANTHROPIC_BASE_URL
      ? "Claude goes through a proxy here, which hides its limits. OPEN_BOT_CLAUDE_USAGE can show them."
      : "Claude only says its limits when it's signed in to a subscription.",
  };
};

/** The last list Claude Code gave, for when it can't be asked. */
let knownModels: ReadonlyArray<ProviderModel> = [];

/**
 * Whether Claude Code can resume a session from this folder: it keeps each one as a file under the
 * folder it ran in, and fails the turn when asked for one that isn't there (cleaned up, or the bot's
 * folder changed since).
 */
export const hasClaudeSession = (sessionId: string, cwd: string): boolean => {
  const config = agentEnv().CLAUDE_CONFIG_DIR ?? NodePath.join(NodeOS.homedir(), ".claude");
  const projects = NodePath.join(config, "projects");
  try {
    const name = NodeFS.realpathSync(cwd).replace(/[^a-zA-Z0-9]/g, "-");
    // A long path is cut, with a hash after it.
    return NodeFS.readdirSync(projects).some(
      (dir) =>
        (dir === name || (name.length > 200 && dir.startsWith(name.slice(0, 200)))) &&
        NodeFS.existsSync(NodePath.join(projects, dir, `${sessionId}.jsonl`)),
    );
  } catch {
    return false;
  }
};

export const claudeAdapter: AgentAdapter = {
  kind: "claude",
  label: "Claude",
  usage: claudeUsage,
  probe: async (): Promise<ProviderStatus> => {
    const base = { kind: "claude" as const, label: "Claude" };
    const bin = which("claude");
    if (!bin)
      return {
        ...base,
        installed: false,
        version: null,
        authenticated: false,
        detail: "claude not found on PATH",
        models: [],
      };
    const [v, status, listed] = await Promise.all([
      run(bin, ["--version"]),
      run(bin, ["auth", "status"]),
      listModels(bin).catch(() => []),
    ]);
    if (listed.length) knownModels = listed;
    let authenticated: boolean | null = null;
    let detail = "Could not read login status";
    try {
      const s = JSON.parse(status.stdout);
      authenticated = Boolean(s.loggedIn);
      detail = s.loggedIn
        ? s.authMethod === "claude.ai"
          ? `Claude ${s.subscriptionType ?? ""} subscription`.replace(/ +/g, " ")
          : `Signed in with ${/token/i.test(String(s.authMethod)) ? "a Claude token" : String(s.authMethod).replace(/_/g, " ")}`
        : "Not logged in — run `claude auth login` on the gateway host";
    } catch {
      // older CLI: leave unknown
    }
    return {
      ...base,
      installed: true,
      version: firstLine(v.stdout) || null,
      authenticated,
      detail,
      models: knownModels,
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
    const resumed = resumeSessionId !== null && hasClaudeSession(resumeSessionId, bot.cwd);
    const input = new InputQueue();
    const abort = new AbortController();
    const turn: { done: ((error: string | null) => void) | null } = { done: null };
    let turnId = "";
    let interrupted = false;
    let streamMessageId = "";
    /** Streamed text block indexes per message, not yet matched to a final text block. */
    const streamTextBlocks = new Map<string, number[]>();
    const tools = new Map<string, { name: string; input: string }>();

    const canUseTool: CanUseTool = async (toolName, toolInput, { signal, suggestions }) => {
      if (toolName === "AskUserQuestion") {
        return {
          behavior: "deny",
          message: "Ask the user directly in your chat reply instead of using AskUserQuestion.",
        };
      }
      const decision = await hooks.requestApproval(
        {
          kind: toolKind(toolName),
          title: `Use ${toolName}`,
          detail: toolInputSummary(toolName, toolInput),
          asks: asksOf(toolName, toolInput),
        },
        signal,
      );
      if (decision === "deny") return { behavior: "deny", message: "The user denied this action." };
      return {
        behavior: "allow",
        updatedInput: toolInput,
        ...(decision === "allow-session" && suggestions ? { updatedPermissions: suggestions } : {}),
      };
    };

    const q: Query = query({
      prompt: input,
      options: {
        cwd: bot.cwd,
        ...(bot.model ? { model: bot.model } : {}),
        ...(bot.reasoningEffort ? { effort: bot.reasoningEffort } : {}),
        ...(resumed ? { resume: resumeSessionId } : {}),
        permissionMode: permissionModeFor(bot.runtimeMode),
        ...(bot.runtimeMode === "full-access" ? { allowDangerouslySkipPermissions: true } : {}),
        canUseTool,
        includePartialMessages: true,
        mcpServers: {
          ...claudeServers(apps),
          [MEMORY_SERVER_NAME]: { type: "stdio" as const, ...memoryCommand(bot.id, threadId) },
          ...(bot.computerUse
            ? { [SERVER_NAME]: { type: "stdio" as const, ...selfCommand(bot) } }
            : {}),
        },
        // Memory tools never ask (bots save on their own); computer reads are free too.
        allowedTools: [
          ...MEMORY_TOOL_IDS,
          ...(bot.computerUse ? (computerAsks(bot) ? READ_ONLY_TOOL_IDS : ALL_TOOL_IDS) : []),
        ],
        settingSources: ["user", "project", "local"],
        systemPrompt: {
          type: "preset",
          preset: "claude_code",
          append: instructionsWithMemory(bot.instructions, memoryPreamble),
        },
        env: agentEnv(),
        abortController: abort,
        ...(which("claude") ? { pathToClaudeCodeExecutable: which("claude")! } : {}),
      },
    });

    const handle = (m: SDKMessage) => {
      switch (m.type) {
        case "system":
          if (m.subtype === "init") hooks.setProviderSessionId(m.session_id);
          return;
        case "stream_event": {
          const ev: any = m.event;
          if (m.parent_tool_use_id) return; // subagent chatter
          if (ev.type === "message_start") streamMessageId = ev.message?.id ?? streamMessageId;
          if (ev.type === "content_block_start" && ev.content_block?.type === "text") {
            const indexes = streamTextBlocks.get(streamMessageId) ?? [];
            indexes.push(ev.index);
            streamTextBlocks.set(streamMessageId, indexes);
          }
          if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta")
            hooks.emit({
              _tag: "AssistantDelta",
              itemId: `${streamMessageId}:${ev.index}`,
              text: ev.delta.text,
            });
          return;
        }
        case "assistant": {
          if (m.parent_tool_use_id) return;
          const msg: any = m.message;
          (msg.content ?? []).forEach((block: any, i: number) => {
            if (block.type === "text" && block.text) {
              // The SDK sends one assistant message per content block, so `i` restarts at 0, while
              // the deltas carry the block's index in the whole reply (a thinking block first makes
              // the text index 1). Reuse the streamed index so the final replaces the live bubble
              // instead of appearing beside it.
              const streamed = streamTextBlocks.get(msg.id);
              const index = streamed?.length ? streamed.shift()! : i;
              if (streamed && !streamed.length) streamTextBlocks.delete(msg.id);
              hooks.emit({
                _tag: "AssistantMessage",
                itemId: `${msg.id}:${index}`,
                text: block.text,
              });
            } else if (block.type === "thinking" && block.thinking)
              hooks.emit({ _tag: "Reasoning", itemId: `${msg.id}:${i}`, text: block.thinking });
            else if (block.type === "tool_use") {
              const summary = toolInputSummary(block.name, block.input ?? {});
              tools.set(block.id, { name: block.name, input: summary });
              hooks.emit({
                _tag: "ToolCall",
                itemId: block.id,
                kind: toolKind(block.name),
                title: block.name,
                input: summary,
                status: "running",
                output: null,
              });
            }
          });
          return;
        }
        case "user": {
          const content: any = (m.message as any).content;
          if (!Array.isArray(content)) return;
          for (const block of content) {
            if (block.type !== "tool_result") continue;
            const tool = tools.get(block.tool_use_id);
            if (!tool) continue;
            hooks.emit({
              _tag: "ToolCall",
              itemId: block.tool_use_id,
              kind: toolKind(tool.name),
              title: tool.name,
              input: tool.input,
              status: block.is_error ? "failed" : "completed",
              output: summarize(toolResultText(block.content)),
            });
          }
          return;
        }
        case "result": {
          const error =
            m.subtype === "success"
              ? m.is_error
                ? m.result
                : null
              : ((m as any).errors ?? []).join("\n") || m.subtype;
          if (resumed && error && /No conversation found/i.test(error))
            hooks.setProviderSessionId(null);
          hooks.emit({
            _tag: "TurnFinished",
            turnId,
            status: interrupted ? "interrupted" : error ? "failed" : "completed",
            error: interrupted ? null : error,
          });
          turn.done?.(null);
          turn.done = null;
          return;
        }
        default:
          return;
      }
    };

    void (async () => {
      let failure: string | null = null;
      try {
        for await (const m of q) handle(m);
      } catch (e) {
        failure = (e as Error).message;
      }
      if (turn.done) {
        hooks.emit({
          _tag: "TurnFinished",
          turnId,
          status: "failed",
          error: failure ?? "Claude session ended",
        });
        turn.done(failure);
        turn.done = null;
      }
      hooks.onExit(failure);
    })();

    return {
      resumed,
      sendTurn: (text, files) =>
        new Promise<void>((resolve) => {
          turnId = NodeCrypto.randomUUID();
          interrupted = false;
          turn.done = () => resolve();
          hooks.emit({ _tag: "TurnStarted", turnId });
          input.push(files.length === 0 ? text : claudeContent(text, files));
        }),
      steer: async (text, files) => {
        if (!turn.done) throw new Error("no turn running");
        input.push(files.length === 0 ? text : claudeContent(text, files), "next");
      },
      interrupt: async () => {
        interrupted = true;
        await q.interrupt().catch(() => undefined);
      },
      close: async () => {
        input.close();
        abort.abort();
      },
    };
  },
};
