import * as NodeChild from "node:child_process";
import * as NodeReadline from "node:readline";

/**
 * Minimal newline-delimited JSON-RPC peer over a child's stdio. Speaks both dialects we need:
 * Codex app-server (JSON-RPC without the `"jsonrpc"` field) and ACP (strict JSON-RPC 2.0).
 * Handles requests in both directions, since agents call *us* for approvals.
 */
export interface JsonRpcError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export class JsonRpcRemoteError extends Error {
  readonly error: JsonRpcError;
  constructor(error: JsonRpcError) {
    super(error.message);
    this.error = error;
  }
}

export interface JsonRpcPeerOptions {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd?: string;
  readonly env: Record<string, string>;
  readonly jsonrpc2: boolean;
  readonly onNotification: (method: string, params: any) => void;
  readonly onRequest: (method: string, params: any) => Promise<unknown>;
  readonly onExit: (code: number | null, stderrTail: string) => void;
}

export class JsonRpcPeer {
  private readonly child: NodeChild.ChildProcessWithoutNullStreams;
  private nextId = 1;
  private readonly pending = new Map<
    number | string,
    { resolve: (v: any) => void; reject: (e: Error) => void }
  >();
  private stderrTail = "";
  private exited = false;

  private readonly options: JsonRpcPeerOptions;

  constructor(options: JsonRpcPeerOptions) {
    this.options = options;
    this.child = NodeChild.spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const lines = NodeReadline.createInterface({ input: this.child.stdout });
    lines.on("line", (line) => this.onLine(line));
    this.child.stderr.on("data", (b: Buffer) => {
      this.stderrTail = (this.stderrTail + b.toString("utf8")).slice(-4000);
    });
    this.child.on("error", (e) => {
      this.stderrTail += `\n${String(e)}`;
    });
    this.child.on("close", (code) => {
      this.exited = true;
      const err = new Error(`process exited (${code}): ${this.stderrTail.trim().slice(-500)}`);
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      options.onExit(code, this.stderrTail);
    });
  }

  get isAlive() {
    return !this.exited;
  }

  private write(message: Record<string, unknown>) {
    if (this.exited) throw new Error("process is not running");
    const payload = this.options.jsonrpc2 ? { jsonrpc: "2.0", ...message } : message;
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  request<T = any>(method: string, params?: unknown): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.write(params === undefined ? { id, method } : { id, method, params });
      } catch (e) {
        this.pending.delete(id);
        reject(e as Error);
      }
    });
  }

  notify(method: string, params?: unknown) {
    this.write(params === undefined ? { method } : { method, params });
  }

  kill() {
    if (!this.exited) this.child.kill("SIGTERM");
  }

  private onLine(line: string) {
    if (!line.trim()) return;
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // stray log line on stdout
    }
    const hasId = msg.id !== undefined && msg.id !== null;
    if (hasId && msg.method === undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new JsonRpcRemoteError(msg.error));
      else p.resolve(msg.result);
      return;
    }
    if (hasId && typeof msg.method === "string") {
      this.options
        .onRequest(msg.method, msg.params)
        .then((result) => this.safeWrite({ id: msg.id, result: result ?? null }))
        .catch((e: unknown) =>
          this.safeWrite({
            id: msg.id,
            error:
              e instanceof JsonRpcRemoteError
                ? e.error
                : { code: -32603, message: String((e as Error)?.message ?? e) },
          }),
        );
      return;
    }
    if (typeof msg.method === "string") this.options.onNotification(msg.method, msg.params);
  }

  private safeWrite(message: Record<string, unknown>) {
    try {
      this.write(message);
    } catch {
      // process went away while we were answering
    }
  }
}

export const methodNotFound = (method: string) =>
  new JsonRpcRemoteError({ code: -32601, message: `open-bot does not handle ${method}` });
