import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { VaultItemInput } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { afterEach, describe, expect, it } from "vite-plus/test";

import * as Attachments from "./attachments.ts";
import { GatewayConfig } from "./config.ts";
import * as Orchestrator from "./orchestrator.ts";
import type { AgentAdapter } from "./providers/adapter.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { Push } from "./push.ts";
import { removeSecretFiles } from "./secrets.ts";
import * as Store from "./store.ts";
import * as Vault from "./vault.ts";
import { VAULT_FILE, VaultFile } from "./vault.ts";

const dirs: string[] = [];
const tempDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-vault-"));
  dirs.push(dir);
  return dir;
};
const written: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
  for (const file of written.splice(0))
    removeSecretFiles(NodePath.basename(NodePath.dirname(file)));
});

const TOKEN = "ghp_exampleTokenValue1234567890";
const PASSWORD = "correct horse battery staple";

const secret = (over: Partial<VaultItemInput> = {}): VaultItemInput => ({
  kind: "secret",
  name: "GITHUB_TOKEN",
  url: "",
  username: "",
  secret: TOKEN,
  notes: "",
  autoUse: false,
  ...over,
});
const login = (over: Partial<VaultItemInput> = {}): VaultItemInput => ({
  kind: "login",
  name: "GitHub",
  url: "https://github.com/login",
  username: "octocat",
  secret: PASSWORD,
  notes: "recovery: 1111-2222",
  autoUse: true,
  ...over,
});

const message = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as { message?: string }).message ?? String(e);
  }
  throw new Error("expected it to throw");
};

describe("VaultFile", () => {
  it("keeps values in a private file and never lists them", () => {
    const path = NodePath.join(tempDir(), VAULT_FILE);
    const vault = new VaultFile(path);
    expect(vault.list()).toEqual([]);
    const s = vault.save(null, secret(), 1000);
    const l = vault.save(null, login(), 2000);
    expect(NodeFS.statSync(path).mode & 0o777).toBe(0o600);
    const listed = vault.list();
    // Logins first, then secrets; metadata and which fields are set, no values.
    expect(listed.map((i) => i.name)).toEqual(["GitHub", "GITHUB_TOKEN"]);
    expect(listed[0]).toMatchObject({
      id: l.id,
      kind: "login",
      username: "octocat",
      url: "https://github.com/login",
      hasSecret: true,
      hasNotes: true,
      autoUse: true,
      lastUsedAt: null,
    });
    expect(listed[1]).toMatchObject({ id: s.id, kind: "secret", hasNotes: false, createdAt: 1000 });
    const json = JSON.stringify(listed);
    expect(json).not.toContain(TOKEN);
    expect(json).not.toContain(PASSWORD);
    expect(json).not.toContain("1111-2222");
    expect(vault.reveal(l.id)).toEqual({ secret: PASSWORD, notes: "recovery: 1111-2222" });
  });

  it("tightens a vault file someone made readable", () => {
    const path = NodePath.join(tempDir(), VAULT_FILE);
    const vault = new VaultFile(path);
    vault.save(null, secret());
    NodeFS.chmodSync(path, 0o644);
    vault.list();
    expect(NodeFS.statSync(path).mode & 0o777).toBe(0o600);
  });

  it("keeps the saved value (and notes) when an edit leaves them empty", () => {
    const vault = new VaultFile(NodePath.join(tempDir(), VAULT_FILE));
    const item = vault.save(null, login());
    const edited = vault.save(item.id, login({ secret: "", notes: null, username: "hubot" }), 5);
    expect(edited.username).toBe("hubot");
    expect(edited.createdAt).toBe(item.createdAt);
    expect(vault.reveal(item.id)).toEqual({ secret: PASSWORD, notes: "recovery: 1111-2222" });
    vault.save(item.id, login({ secret: "new-password", notes: "" }));
    expect(vault.reveal(item.id)).toEqual({ secret: "new-password", notes: "" });
  });

  it("checks names, values and kinds", () => {
    const vault = new VaultFile(NodePath.join(tempDir(), VAULT_FILE));
    expect(message(() => vault.save(null, secret({ name: " " })))).toMatch(/name/);
    expect(message(() => vault.save(null, secret({ name: "github token" })))).toMatch(
      /environment variable/,
    );
    expect(message(() => vault.save(null, secret({ secret: "" })))).toMatch(/value/);
    expect(message(() => vault.save(null, login({ secret: "" })))).toMatch(/password/);
    const item = vault.save(null, secret());
    expect(message(() => vault.save(null, secret({ name: "github_token" })))).toMatch(
      /already an item called/,
    );
    expect(message(() => vault.save(item.id, login()))).toMatch(/can't change/);
    expect(() => vault.save("nope", secret())).toThrow();
    // A login's name is free text; it only has to be unique.
    expect(vault.save(null, login({ name: "My bank (joint)" })).name).toBe("My bank (joint)");
  });

  it("finds an item by name, id or site, and forgets it on delete", () => {
    const vault = new VaultFile(NodePath.join(tempDir(), VAULT_FILE));
    const s = vault.save(null, secret());
    const l = vault.save(null, login());
    expect(vault.find("github_token")?.id).toBe(s.id);
    expect(vault.find(l.id)?.secret).toBe(PASSWORD);
    expect(vault.find("github.com")?.id).toBe(l.id);
    expect(vault.find("https://www.github.com/settings")?.id).toBe(l.id);
    expect(vault.find("gitlab.com")).toBeNull();
    expect(vault.find("")).toBeNull();
    vault.markUsed(s.id, 42);
    expect(vault.list().find((i) => i.id === s.id)?.lastUsedAt).toBe(42);
    vault.delete(s.id);
    expect(vault.find("GITHUB_TOKEN")).toBeNull();
    expect(() => vault.delete(s.id)).toThrow();
  });

  it("masks only long values everywhere", () => {
    const vault = new VaultFile(NodePath.join(tempDir(), VAULT_FILE));
    vault.save(null, secret());
    vault.save(null, secret({ name: "PIN", secret: "1234" }));
    expect(vault.maskValues()).toEqual([TOKEN]);
  });
});

/** A turn that stays running until `finish` is called with what its last tool printed. */
const heldAgent = () => {
  let finish: (output: string) => void = () => {};
  const adapter: AgentAdapter = {
    kind: "claude",
    label: "Held",
    probe: async () => ({
      kind: "claude",
      label: "Held",
      installed: true,
      version: null,
      authenticated: true,
      detail: "",
      models: [],
    }),
    start: async ({ hooks }) => ({
      resumed: false,
      sendTurn: async () => {
        hooks.emit({ _tag: "TurnStarted", turnId: "t1" });
        const output = await new Promise<string>((resolve) => (finish = resolve));
        hooks.emit({
          _tag: "ToolCall",
          itemId: "cmd",
          kind: "command",
          title: "Run command",
          input: 'cat "$file"',
          status: "completed",
          output,
        });
        hooks.emit({ _tag: "TurnFinished", turnId: "t1", status: "completed", error: null });
      },
      interrupt: async () => {},
      close: async () => {},
    }),
  };
  return { adapter, finish: (output: string) => finish(output) };
};

const orchestratorLayer = (adapter: AgentAdapter) => {
  const dataDir = tempDir();
  const config = Layer.succeed(GatewayConfig, {
    host: "127.0.0.1",
    port: 0,
    dataDir,
    dbPath: NodePath.join(dataDir, "gateway.sqlite"),
    token: Redacted.make("t"),
    webDistDir: null,
    defaultCwd: dataDir,
    allowedOrigins: [],
  });
  return Orchestrator.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          ProviderRegistry,
          ProviderRegistry.of({
            adapter: () => adapter,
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
    Layer.provide(config),
  );
};

const settle = Effect.promise(() => new Promise((r) => setTimeout(r, 30)));

describe("vault_use through the orchestrator", () => {
  it("asks first, writes a private file, and keeps the value out of the chat", async () => {
    const agent = heldAgent();
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.Orchestrator;
        const vault = yield* Vault.Vault;
        const bot = yield* orchestrator.createBot({
          name: "Builder",
          avatar: { shape: "fox", color: "white" },
          provider: "claude",
          model: null,
          cwd: NodeOS.tmpdir(),
          instructions: "",
          runtimeMode: "full-access",
          computerUse: false,
        });
        yield* vault.save(null, secret());
        // Outside a turn there's no chat to ask in.
        const early = yield* Effect.flip(orchestrator.useVault(bot.id, null, "GITHUB_TOKEN"));
        const thread = yield* orchestrator.createThread(bot.id, null);
        yield* orchestrator.send(thread.id, "deploy it", []);
        yield* settle;

        const missing = yield* Effect.flip(orchestrator.useVault(bot.id, null, "NPM_TOKEN"));

        // Not autoUse: an approval card, and nothing happens until it's answered.
        const fiber = yield* Effect.forkChild(orchestrator.useVault(bot.id, null, "github_token"));
        yield* settle;
        const asked = (yield* orchestrator.history(thread.id, 1e9, 1000)).events
          .map((e) => e.event)
          .find((e) => e._tag === "ApprovalRequested");
        if (asked?._tag !== "ApprovalRequested") throw new Error("no approval card");
        yield* orchestrator.respondApproval(thread.id, asked.requestId, "allow-session");
        const used = yield* Fiber.join(fiber);
        // "Allow for this chat": the next use doesn't ask again.
        const again = yield* orchestrator.useVault(bot.id, null, "GITHUB_TOKEN");

        const file = used.files.GITHUB_TOKEN!;
        written.push(file, again.files.GITHUB_TOKEN!);
        const value = NodeFS.readFileSync(file, "utf8");
        const mode = NodeFS.statSync(file).mode & 0o777;
        // The bot's command prints it anyway.
        agent.finish(`token is ${value}`);
        yield* settle;
        const events = (yield* orchestrator.history(thread.id, 1e9, 1000)).events;
        return { early, missing, asked, used, value, mode, events, again };
      }).pipe(Effect.provide(orchestratorLayer(agent.adapter))),
    );
    expect(result.early.message).toMatch(/during a turn/);
    expect(result.missing.message).toMatch(
      /Nothing in the vault is called "NPM_TOKEN".*GITHUB_TOKEN/,
    );
    expect(result.asked).toMatchObject({ title: "Use vault item GITHUB_TOKEN", kind: "other" });
    expect(result.used).toMatchObject({ kind: "secret", name: "GITHUB_TOKEN", username: "" });
    expect(result.value).toBe(TOKEN);
    expect(result.mode).toBe(0o600);
    const approvals = result.events.filter((e) => e.event._tag === "ApprovalRequested");
    expect(approvals).toHaveLength(1);
    const log = JSON.stringify(result.events);
    expect(log).not.toContain(TOKEN);
    expect(log).toContain("token is ••••••");
    // The turn ended: its files are gone.
    expect(NodeFS.existsSync(result.used.files.GITHUB_TOKEN!)).toBe(false);
  });

  it("uses an item without asking when it allows that, and refuses a denied one", async () => {
    const agent = heldAgent();
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.Orchestrator;
        const vault = yield* Vault.Vault;
        const bot = yield* orchestrator.createBot({
          name: "Shopper",
          avatar: { shape: "fox", color: "white" },
          provider: "claude",
          model: null,
          cwd: NodeOS.tmpdir(),
          instructions: "",
          runtimeMode: "approval-required",
          computerUse: false,
        });
        yield* vault.save(null, login());
        yield* vault.save(null, secret());
        const thread = yield* orchestrator.createThread(bot.id, null);
        yield* orchestrator.send(thread.id, "log in", []);
        yield* settle;
        const used = yield* orchestrator.useVault(bot.id, null, "github.com");
        for (const f of Object.values(used.files)) written.push(f);
        const files = Object.fromEntries(
          Object.entries(used.files).map(([k, f]) => [k, NodeFS.readFileSync(f, "utf8")]),
        );
        const fiber = yield* Effect.forkChild(
          Effect.flip(orchestrator.useVault(bot.id, null, "GITHUB_TOKEN")),
        );
        yield* settle;
        const asked = (yield* orchestrator.history(thread.id, 1e9, 1000)).events
          .map((e) => e.event)
          .find((e) => e._tag === "ApprovalRequested");
        if (asked?._tag !== "ApprovalRequested") throw new Error("no approval card");
        yield* orchestrator.respondApproval(thread.id, asked.requestId, "deny");
        const denied = yield* Fiber.join(fiber);
        const lastUsed = (yield* vault.list).find((i) => i.kind === "login")?.lastUsedAt;
        agent.finish("done");
        yield* settle;
        return { used, files, denied, lastUsed };
      }).pipe(Effect.provide(orchestratorLayer(agent.adapter))),
    );
    expect(result.used).toMatchObject({
      kind: "login",
      name: "GitHub",
      username: "octocat",
      url: "https://github.com/login",
    });
    expect(result.files).toEqual({ password: PASSWORD, notes: "recovery: 1111-2222" });
    expect(result.denied.message).toMatch(/didn't allow/);
    expect(result.lastUsed).toBeTypeOf("number");
  });
});
