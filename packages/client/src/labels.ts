import type { ProviderKind, ReasoningEffort, RuntimeMode } from "@open-bot/contracts";

export const providerLabel: Record<ProviderKind, string> = {
  codex: "Codex",
  claude: "Claude",
  antigravity: "Antigravity",
};

export const runtimeModeInfo: Record<
  RuntimeMode,
  { label: string; short: string; detail: string }
> = {
  "approval-required": {
    label: "Ask first",
    short: "Ask first",
    detail: "Every command and every edit outside the sandbox waits for your OK.",
  },
  "auto-accept-edits": {
    label: "Auto-accept edits",
    short: "Auto edits",
    detail: "File edits go through on their own; shell commands still ask.",
  },
  "full-access": {
    label: "Full access",
    short: "Full access",
    detail: "Never asks. The provider's bypass mode, for trusted work only.",
  },
};

/** What to do on the gateway when an agent isn't ready: a sentence, with the command (if any) as code. */
export type AgentFix = { readonly lead: string; readonly cmd?: string; readonly tail?: string };
export const AGENT_FIX: Record<string, { install: AgentFix; login: AgentFix }> = {
  codex: {
    install: { lead: "Not installed. On the gateway, run", cmd: "npm install -g @openai/codex" },
    login: { lead: "Not signed in. On the gateway, run", cmd: "codex login" },
  },
  claude: {
    install: {
      lead: "Not installed. On the gateway, run",
      cmd: "npm install -g @anthropic-ai/claude-code",
    },
    login: { lead: "Not signed in. On the gateway, run", cmd: "claude auth login" },
  },
  antigravity: {
    install: {
      lead: "Not installed. Install the Antigravity CLI",
      cmd: "agy",
      tail: "on the gateway.",
    },
    login: { lead: "Not signed in. On the gateway, run", cmd: "agy", tail: "once to sign in." },
  },
};

/** Reasoning levels for the bot form; `null` = the model's default. */
export const reasoningEffortInfo: Record<ReasoningEffort, { label: string; detail: string }> = {
  low: { label: "Low", detail: "Quickest replies, least thinking." },
  medium: { label: "Medium", detail: "Balanced speed and depth." },
  high: { label: "High", detail: "Thinks harder on tricky work." },
  xhigh: { label: "Extra high", detail: "Deep reasoning for hard problems." },
  max: { label: "Max", detail: "As much thinking as the model allows (Extra high on Codex)." },
};
export const REASONING_EFFORTS = Object.keys(reasoningEffortInfo) as ReasoningEffort[];

/** "Can use the computer" → which one (docs/bot-desktops.md). */
export const computerDesktopInfo: Record<
  "own" | "mine",
  { label: string; detail: (host: string) => string }
> = {
  own: {
    label: "Its own desktop",
    detail: () =>
      "A desktop of its own on the gateway, so it never gets in your way or another bot's. Sign in to sites there once, with Take control.",
  },
  mine: {
    label: "My desktop",
    detail: (host) =>
      `Your live desktop on ${host}, where you're already signed in. One bot at a time.`,
  },
};
