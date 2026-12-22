import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { Avatar, BotInput, RuntimeMode } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { afterEach, describe, expect, it } from "vite-plus/test";

import * as Attachments from "./attachments.ts";
import { GatewayConfig } from "./config.ts";
import * as Orchestrator from "./orchestrator.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { Push } from "./push.ts";
import * as Store from "./store.ts";
import * as Vault from "./vault.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const run = <E>(program: Effect.Effect<void, E, Orchestrator.Orchestrator>) => {
  const dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-create-"));
  dirs.push(dataDir);
  const layer = Orchestrator.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          ProviderRegistry,
          ProviderRegistry.of({
            adapter: () => {
              throw new Error("nobody talks here");
            },
            statuses: () => Effect.succeed([]),
            usage: Effect.succeed([]),
          }),
        ),
        Layer.succeed(
          Push,
          Push.of({ status: { configured: false, detail: null }, notify: () => Effect.void }),
        ),
      ),
    ),
    Layer.provideMerge(Attachments.layer),
    Layer.provideMerge(Vault.layer),
    Layer.provideMerge(Store.layer),
    Layer.provide(
      Layer.succeed(GatewayConfig, {
        host: "127.0.0.1",
        port: 0,
        dataDir,
        dbPath: NodePath.join(dataDir, "gateway.sqlite"),
        token: Redacted.make("t"),
        webDistDir: null,
        defaultCwd: dataDir,
        allowedOrigins: [],
      }),
    ),
  );
  return Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layer)));
};

const duck: Avatar = { shape: "duck", color: "yellow" };
const input = (name: string, runtimeMode: RuntimeMode = "full-access"): BotInput => ({
  name,
  avatar: duck,
  provider: "codex",
  model: null,
  cwd: NodeOS.tmpdir(),
  instructions: "",
  runtimeMode,
  computerUse: false,
});

describe("making bots", () => {
  it("never leaves two that look the same, whoever makes them", () =>
    run(
      Effect.gen(function* () {
        const { createBot, createTeammate } = yield* Orchestrator.Orchestrator;
        const first = yield* createBot(input("Parcel tracker"));
        expect(first.avatar).toEqual(duck);
        // A script or an older app that copies the first one's look.
        const second = yield* createBot(input("Dr Egg"));
        expect(second.avatar.shape).not.toBe("duck");
        // A bot asking for a look that's taken, for one that's free, and for none.
        const args = { instructions: "You help." };
        const taken = yield* createTeammate(first.id, null, { ...args, name: "A", icon: "duck" });
        expect(taken.avatar.shape).not.toBe("duck");
        const free = yield* createTeammate(first.id, null, {
          ...args,
          name: "B",
          icon: "rocket",
          color: "teal",
        });
        expect(free.avatar).toEqual({ shape: "rocket", color: "teal" });
        const any = yield* createTeammate(first.id, null, { ...args, name: "C" });
        const shapes = [first, second, taken, free, any].map((b) => b.avatar.shape);
        expect(new Set(shapes).size).toBe(5);
      }),
    ));

  it("gives them full access, but a bot that has to ask can't hand out more than it has", () =>
    run(
      Effect.gen(function* () {
        const { createBot, createTeammate } = yield* Orchestrator.Orchestrator;
        const free = yield* createBot(input("Free"));
        const careful = yield* createBot(input("Careful", "approval-required"));
        const make = (maker: string, name: string, permissions?: string) =>
          createTeammate(maker, null, { name, instructions: "You help.", permissions });
        expect((yield* make(free.id, "A")).runtimeMode).toBe("full-access");
        expect((yield* make(free.id, "B", "approval-required")).runtimeMode).toBe(
          "approval-required",
        );
        expect((yield* make(careful.id, "C", "approval-required")).runtimeMode).toBe(
          "approval-required",
        );
        // Outside a turn there's nobody to ask.
        const refused = yield* make(careful.id, "D").pipe(Effect.flip);
        expect("message" in refused && refused.message).toMatch(/didn't allow/);
      }),
    ));

  it("says what's missing", () =>
    run(
      Effect.gen(function* () {
        const { createBot, createTeammate } = yield* Orchestrator.Orchestrator;
        const maker = yield* createBot(input("Maker"));
        const refused = (args: Record<string, unknown>) =>
          createTeammate(maker.id, null, args).pipe(
            Effect.flip,
            Effect.map((e) => ("message" in e ? e.message : "")),
          );
        expect(yield* refused({ instructions: "x" })).toMatch(/name/);
        expect(yield* refused({ name: "New" })).toMatch(/instructions/);
        expect(yield* refused({ name: "maker", instructions: "x" })).toMatch(/already/);
        expect(yield* refused({ name: "N", instructions: "x", folder: "/nope/x" })).toMatch(
          /no folder/,
        );
      }),
    ));
});
