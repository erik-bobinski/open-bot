import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  GatewayError,
  NotFoundError,
  type TerminalEvent,
  type TerminalOpen,
} from "@open-bot/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Pty from "node-pty";

import { GatewayConfig } from "./config.ts";

/**
 * Interactive shells on the gateway host. A PTY is owned by the `terminal.start` stream:
 * when the client unsubscribes or disconnects, the stream's scope closes and the shell dies.
 */
export interface TerminalsShape {
  readonly start: (open: TerminalOpen) => Stream.Stream<TerminalEvent, GatewayError>;
  readonly write: (terminalId: string, data: string) => Effect.Effect<void, NotFoundError>;
  readonly resize: (
    terminalId: string,
    cols: number,
    rows: number,
  ) => Effect.Effect<void, NotFoundError>;
}

export class Terminals extends Context.Service<Terminals, TerminalsShape>()("open-bot/Terminals") {}

/** On a Mac shells start through a helper, which node-pty 1.1.0 ships without the right to run. */
const letHelperRun = () => {
  if (process.platform !== "darwin") return;
  const pty = NodeModule.createRequire(import.meta.url).resolve("node-pty/package.json");
  const built = `prebuilds/darwin-${process.arch}/spawn-helper`;
  try {
    NodeFS.chmodSync(NodePath.join(NodePath.dirname(pty), built), 0o755);
  } catch {
    // Built on this machine instead, where it's fine.
  }
};

export const make = Effect.gen(function* () {
  const config = yield* GatewayConfig;
  const ptys = new Map<string, Pty.IPty>();
  const shell = process.env.SHELL ?? "/bin/bash";
  letHelperRun();

  const lookup = (terminalId: string): Effect.Effect<Pty.IPty, NotFoundError> => {
    const pty = ptys.get(terminalId);
    return pty
      ? Effect.succeed(pty)
      : Effect.fail(new NotFoundError({ entity: "terminal", id: terminalId }));
  };

  yield* Effect.addFinalizer(() => Effect.sync(() => ptys.forEach((p) => p.kill())));

  return Terminals.of({
    start: (open) =>
      Stream.callback<TerminalEvent, GatewayError>((queue) =>
        Effect.gen(function* () {
          const terminalId = NodeCrypto.randomUUID();
          const pty = yield* Effect.acquireRelease(
            Effect.try({
              try: () =>
                Pty.spawn(shell, ["-l"], {
                  name: "xterm-256color",
                  cols: Math.max(10, Math.round(open.cols)),
                  rows: Math.max(4, Math.round(open.rows)),
                  cwd: open.cwd ?? config.defaultCwd ?? NodeOS.homedir(),
                  env: {
                    ...(process.env as Record<string, string>),
                    TERM: "xterm-256color",
                    COLORTERM: "truecolor",
                  },
                }),
              catch: (e) => new GatewayError({ message: `Couldn't start a shell: ${String(e)}` }),
            }),
            (p) =>
              Effect.sync(() => {
                ptys.delete(terminalId);
                try {
                  p.kill();
                } catch {
                  // already exited
                }
              }),
          );
          ptys.set(terminalId, pty);
          Queue.offerUnsafe(queue, { _tag: "Started", terminalId, shell });
          pty.onData((data) => Queue.offerUnsafe(queue, { _tag: "Output", data }));
          pty.onExit(({ exitCode }) => {
            Queue.offerUnsafe(queue, { _tag: "Exited", exitCode });
            Queue.endUnsafe(queue);
          });
        }),
      ),
    write: (terminalId, data) => lookup(terminalId).pipe(Effect.map((p) => p.write(data))),
    resize: (terminalId, cols, rows) =>
      lookup(terminalId).pipe(
        Effect.map((p) => p.resize(Math.max(10, Math.round(cols)), Math.max(4, Math.round(rows)))),
      ),
  });
});

export const layer = Layer.effect(Terminals, make);
