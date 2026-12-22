import * as NodeChild from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/**
 * Agents must use the host's *own* subscription logins (~/.codex, ~/.claude, Antigravity's
 * Google login), so strip anything that would silently redirect them to an API key or proxy —
 * e.g. when the gateway itself is launched from inside another agent harness.
 */
const STRIPPED_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CONFIG_DIR",
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SSE_PORT",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "CODEX_HOME",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
];

/**
 * Settings the agents may take from the gateway's environment on purpose: another login or config
 * folder, or a proxy for Claude. Everything else that looks like a key is stripped (above).
 */
const PASSTHROUGH: Record<string, string> = {
  OPEN_BOT_CLAUDE_CONFIG_DIR: "CLAUDE_CONFIG_DIR",
  OPEN_BOT_CODEX_HOME: "CODEX_HOME",
  OPEN_BOT_ANTHROPIC_BASE_URL: "ANTHROPIC_BASE_URL",
  OPEN_BOT_ANTHROPIC_AUTH_TOKEN: "ANTHROPIC_AUTH_TOKEN",
};

export const agentEnv = (): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !STRIPPED_ENV.includes(k)) env[k] = v;
  }
  for (const [from, to] of Object.entries(PASSTHROUGH)) {
    const v = process.env[from];
    if (v) env[to] = v;
  }
  return env;
};

/** Resolve a command on PATH to an absolute path (follows mise shims/wrappers as-is). */
export const which = (cmd: string): string | null => {
  for (const dir of (process.env.PATH ?? "").split(NodePath.delimiter)) {
    if (!dir) continue;
    const full = NodePath.join(dir, cmd);
    try {
      NodeFS.accessSync(full, NodeFS.constants.X_OK);
      return full;
    } catch {
      // keep looking
    }
  }
  return null;
};

export interface RunResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export const run = (
  cmd: string,
  args: ReadonlyArray<string>,
  options: { timeoutMs?: number; env?: Record<string, string>; input?: Buffer | string } = {},
): Promise<RunResult> =>
  new Promise((resolve) => {
    const child = NodeChild.spawn(cmd, args, {
      env: options.env ?? agentEnv(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    const out: Array<Buffer> = [];
    const err: Array<Buffer> = [];
    const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs ?? 15_000);
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.stderr.on("data", (b: Buffer) => err.push(b));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout: "", stderr: String(e) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });

export const runBuffer = (
  cmd: string,
  args: ReadonlyArray<string>,
  env: Record<string, string>,
  timeoutMs = 10_000,
): Promise<{ code: number | null; stdout: Buffer; stderr: string }> =>
  new Promise((resolve) => {
    const child = NodeChild.spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    const out: Array<Buffer> = [];
    const err: Array<Buffer> = [];
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.stderr.on("data", (b: Buffer) => err.push(b));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout: Buffer.alloc(0), stderr: String(e) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString("utf8") });
    });
  });

export const firstLine = (s: string) => s.trim().split("\n")[0]?.trim() ?? "";
