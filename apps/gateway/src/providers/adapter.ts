import type { SavedAttachment } from "../attachments.ts";
import type {
  AgentUsage,
  AppConnection,
  ApprovalDecision,
  Asks,
  Bot,
  ProviderKind,
  ProviderStatus,
  ThreadEvent,
  ToolKind,
} from "@open-bot/contracts";

/**
 * The imperative edge. Each adapter wraps one CLI's native protocol (Codex app-server JSON-RPC,
 * Claude Agent SDK, ACP for Antigravity) behind this small Promise-based interface; the Effect
 * runtime (`ThreadRuntime`) owns lifecycles, persistence, fan-out and approvals around it.
 */
export interface ApprovalRequest {
  readonly kind: ToolKind;
  readonly title: string;
  readonly detail: string;
  /** What permission rules go by, or null for a request only a person can answer. */
  readonly asks: Asks | null;
}

export interface AgentHooks {
  /** Normalized events. `AssistantDelta` is broadcast but not persisted. */
  readonly emit: (
    event: Exclude<ThreadEvent, { _tag: "UserMessage" | "ApprovalRequested" | "ApprovalResolved" }>,
  ) => void;
  /** Ask the human (via any connected client). Resolves when someone decides. */
  readonly requestApproval: (
    request: ApprovalRequest,
    signal: AbortSignal,
  ) => Promise<ApprovalDecision>;
  /**
   * Remember the provider-side session id so the thread survives gateway restarts. Null: the one it
   * was given is gone, so the next message starts a new one.
   */
  readonly setProviderSessionId: (id: string | null) => void;
  /** The underlying process died; the runtime drops the session and restarts it on next send. */
  readonly onExit: (error: string | null) => void;
}

export interface AgentSession {
  /**
   * It picked up the session it was given (`resumeSessionId`), so it knows the chat up to then.
   * Otherwise it's new here and gets told what was said (catchUp.ts).
   */
  readonly resumed: boolean;
  /** Runs one turn. Resolves once the provider reports the turn finished. */
  /** `files` are already saved on this host; adapters inline images where the provider can. */
  readonly sendTurn: (text: string, files: ReadonlyArray<SavedAttachment>) => Promise<void>;
  /**
   * Steer: deliver a message into the turn that's running, at the agent's next opportunity, so it
   * becomes part of that turn instead of the next one. Absent when the agent can't; rejects when
   * it couldn't this time (no turn running, the agent refused). The caller then queues it.
   */
  readonly steer?: (text: string, files: ReadonlyArray<SavedAttachment>) => Promise<void>;
  readonly interrupt: () => Promise<void>;
  readonly close: () => Promise<void>;
}

export interface StartOptions {
  readonly bot: Bot;
  /** The chat it runs for: the bot's tools name it, so their cards show in the right place. */
  readonly threadId: string;
  /** This agent's own session in the chat, never another's. */
  readonly resumeSessionId: string | null;
  readonly hooks: AgentHooks;
  /** Long-term memory instructions + digest; every bot gets memory. */
  readonly memoryPreamble: string;
  /** Connected apps (MCP servers) that apply to this bot. */
  readonly apps: ReadonlyArray<AppConnection>;
}

/** The bot's own instructions followed by its memory preamble. */
export const instructionsWithMemory = (instructions: string, memoryPreamble: string): string =>
  [instructions.trim(), memoryPreamble.trim()].filter(Boolean).join("\n\n");

export interface AgentAdapter {
  readonly kind: ProviderKind;
  readonly label: string;
  readonly probe: () => Promise<ProviderStatus>;
  readonly start: (options: StartOptions) => Promise<AgentSession>;
  /** Subscription limits and token use, where the agent reports them. */
  readonly usage?: () => Promise<AgentUsage>;
}

export const summarize = (value: unknown, max = 4000): string => {
  const s = typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
  return s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more chars)` : s;
};
