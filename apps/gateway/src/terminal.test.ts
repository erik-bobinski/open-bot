import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { describe, expect, it, vi } from "vite-plus/test";

import { tempDir } from "./chatWorld.testkit.ts";
import { GatewayConfig } from "./config.ts";
import * as Terminal from "./terminal.ts";

describe("the terminal", () => {
  it("starts a shell that does what's typed", async () => {
    const dataDir = tempDir();
    // Not yours: it would keep what's typed here in its history.
    vi.stubEnv("SHELL", "/bin/sh");
    vi.stubEnv("HOME", dataDir);
    const config = Layer.succeed(GatewayConfig, {
      host: "127.0.0.1",
      port: 0,
      dataDir,
      dbPath: `${dataDir}/gateway.sqlite`,
      token: Redacted.make("t"),
      webDistDir: null,
      defaultCwd: dataDir,
      allowedOrigins: [],
    });
    let shown = "";
    await Effect.runPromise(
      Effect.gen(function* () {
        const terminals = yield* Terminal.Terminals;
        yield* terminals.start({ cols: 80, rows: 24, cwd: null }).pipe(
          Stream.tap((event) =>
            event._tag === "Started"
              ? terminals.write(event.terminalId, "echo is-$((6*7))\n")
              : Effect.sync(() => {
                  if (event._tag === "Output") shown += event.data;
                }),
          ),
          Stream.takeUntil(() => shown.includes("is-42")),
          Stream.runDrain,
        );
      }).pipe(
        Effect.provide(Terminal.layer.pipe(Layer.provide(config))),
        Effect.timeout("15 seconds"),
      ),
    );
    vi.unstubAllEnvs();
    expect(shown).toContain("is-42");
  });
});
