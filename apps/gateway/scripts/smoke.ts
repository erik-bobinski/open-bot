/**
 * End-to-end smoke test against a running gateway, using the same Effect RPC client the UI uses.
 *
 *   node apps/gateway/scripts/smoke.ts <baseUrl> <token> [codex|claude|antigravity ...]
 *
 * `--computer` gives the bot computer-use tools and asks for a read-only look at the desktop.
 * `--tools` asks the bot to run a shell command instead, and approves it over RPC.
 * `--rule` is `--tools` with a Never ask rule for that command (Settings → Permissions) instead:
 * the gateway approves it on its own, and the rule is removed afterwards.
 * `--vault` saves a throwaway secret in the Vault, has the bot vault_use it and read the file
 * (approving its card), then checks the value appears nowhere in the chat's events.
 *
 * Creates a throwaway bot per provider in a temp dir, sends "reply with the word ok",
 * prints the normalized event stream, then deletes the bot. Spends a few tokens per provider.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { GatewayRpcs, PROTOCOL_VERSION, type ProviderKind } from "@open-bot/contracts";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

const args = process.argv.slice(2);
const withRule = args.includes("--rule");
const withVault = args.includes("--vault");
const withTools = args.includes("--tools") || withRule || withVault;
const VAULT_NAME = "OPEN_BOT_SMOKE_TOKEN";
const vaultValue = `smoke-${NodeCrypto.randomBytes(12).toString("hex")}`;
const vaultHash = NodeCrypto.createHash("sha256").update(vaultValue).digest("hex");
const withComputer = args.includes("--computer");
const [baseUrl = "http://127.0.0.1:4773", token = "", ...kinds] = args.filter(
  (a) => !a.startsWith("--"),
);
const providers = (kinds.length ? kinds : ["codex", "claude"]) as Array<ProviderKind>;
const wsUrl = `${baseUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}&v=${PROTOCOL_VERSION}`;

const ProtocolLive = RpcClient.layerProtocolSocket().pipe(
  Layer.provide(Socket.layerWebSocket(wsUrl)),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
  Layer.provide(RpcSerialization.layerJson),
);

const program = Effect.gen(function* () {
  const client = yield* RpcClient.make(GatewayRpcs);
  const info = yield* client["server.getInfo"]();
  console.log("server:", info);
  const statuses = yield* client["providers.list"]({ refresh: false });
  for (const s of statuses)
    console.log(
      `provider ${s.kind}: installed=${s.installed} auth=${s.authenticated} ${s.version ?? ""} — ${s.detail} (${s.models.length} models)`,
    );

  const before = yield* client["settings.get"]();
  if (withRule)
    yield* client["settings.update"]({
      settings: {
        ...before,
        rules: [
          ...(before.rules ?? []),
          { id: "smoke-rule", action: "allow", pattern: "echo open-bot-*", createdAt: Date.now() },
        ],
      },
    });
  const vaultItem = withVault
    ? yield* client["vault.save"]({
        id: null,
        input: {
          kind: "secret",
          name: VAULT_NAME,
          url: "",
          username: "",
          secret: vaultValue,
          notes: null,
          autoUse: false,
        },
      })
    : null;
  if (vaultItem) console.log("vault item:", JSON.stringify(vaultItem));
  const cwd = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-smoke-"));
  for (const provider of providers) {
    console.log(`\n── ${provider} ──`);
    const bot = yield* client["bots.create"]({
      input: {
        name: `smoke-${provider}`,
        avatar: { shape: "bear", color: "sand" },
        provider,
        model: null,
        cwd,
        instructions: "",
        runtimeMode: "approval-required",
        computerUse: withComputer,
      },
    });
    const thread = yield* client["threads.create"]({ botId: bot.id, title: null });
    yield* client["threads.send"]({
      threadId: thread.id,
      text: withComputer
        ? (process.env.SMOKE_PROMPT ??
          "Use your open-computer MCP tools: call computer_windows, then computer_screenshot. Do not click, type or launch anything. Reply with only the number of windows and the screenshot's pixel dimensions.")
        : withVault
          ? (process.env.SMOKE_PROMPT ??
            `Use the vault_use tool (open-memory MCP server) to get ${VAULT_NAME}. Then run \`cat <file>\` and \`sha256sum <file>\` on the file path it returns, and tell me the sha256 it printed. Don't repeat the value itself.`)
          : withTools
            ? (process.env.SMOKE_PROMPT ??
              "Run the shell command `echo open-bot-approval-test` and tell me its output.")
            : "Reply with just the word ok. Do not use any tools.",
    });
    yield* client["threads.subscribe"]({ threadId: thread.id, afterSeq: 0 }).pipe(
      Stream.tap((item) =>
        Effect.sync(() => {
          if (item._tag === "Synchronized") return console.log(`  [synchronized @${item.lastSeq}]`);
          const { seq, ephemeral, event } = item.envelope;
          console.log(
            `  ${ephemeral ? "~" : seq} ${event._tag} ${JSON.stringify(event).slice(0, withVault ? 600 : 160)}`,
          );
        }).pipe(
          Effect.andThen(
            !withRule && item._tag === "Event" && item.envelope.event._tag === "ApprovalRequested"
              ? client["threads.respondApproval"]({
                  threadId: thread.id,
                  requestId: item.envelope.event.requestId,
                  decision: "allow",
                })
              : Effect.void,
          ),
        ),
      ),
      Stream.takeUntil(
        (item) => item._tag === "Event" && item.envelope.event._tag === "TurnFinished",
      ),
      Stream.runDrain,
      Effect.timeout(withVault ? "300 seconds" : "120 seconds"),
    );
    if (withVault) {
      const { events } = yield* client["threads.history"]({
        threadId: thread.id,
        beforeSeq: 1e9,
        limit: 2000,
      });
      const log = JSON.stringify(events);
      console.log(
        `  vault value in the chat's ${events.length} events: ${log.includes(vaultValue) ? "YES (leak!)" : "no"}`,
      );
      console.log(
        `  file's sha256 (${vaultHash}) in the chat: ${log.includes(vaultHash) ? "yes" : "no"}`,
      );
      console.log(`  masked output (••••••) in the chat: ${log.includes("••••••") ? "yes" : "no"}`);
    }
    yield* client["bots.delete"]({ botId: bot.id });
  }
  if (withRule) yield* client["settings.update"]({ settings: before });
  if (vaultItem) {
    const listed = yield* client["vault.list"]();
    console.log("vault after:", JSON.stringify(listed.find((i) => i.id === vaultItem.id)));
    yield* client["vault.delete"]({ id: vaultItem.id });
  }
}).pipe(Effect.provide(ProtocolLive), Effect.scoped);

NodeRuntime.runMain(program);
