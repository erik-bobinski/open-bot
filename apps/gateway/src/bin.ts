import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import * as Config from "./config.ts";
import { runComputerMcpServer } from "./mcp/computerServer.ts";
import { runMemoryMcpServer } from "./mcp/memoryServer.ts";
import { doctor, pairWatch, setup } from "./setup.ts";
import * as Server from "./server.ts";
import { BUILD } from "./version.ts";

const hostFlag = Flag.String("host").pipe(
  Flag.withDescription("Interface to bind. Default 127.0.0.1 (expose with Tailscale Serve)."),
  Flag.optional,
);
const portFlag = Flag.Int("port").pipe(
  Flag.withDescription(`Port. Default ${Config.DEFAULT_PORT}.`),
  Flag.optional,
);
const dataDirFlag = Flag.String("data-dir").pipe(
  Flag.withDescription("State directory (sqlite, token). Default ~/.open-bot."),
  Flag.optional,
);

const toFlags = (o: {
  host: Option.Option<string>;
  port: Option.Option<number>;
  dataDir: Option.Option<string>;
}): Config.GatewayFlags => ({
  host: Option.getOrUndefined(o.host),
  port: Option.getOrUndefined(o.port),
  dataDir: Option.getOrUndefined(o.dataDir),
});

const serve = Command.make(
  "serve",
  { host: hostFlag, port: portFlag, dataDir: dataDirFlag },
  (opts) => Layer.launch(Server.layer(toFlags(opts))),
).pipe(Command.withDescription("Run the gateway (agents + remote control) on this machine."));

const token = Command.make("token", { dataDir: dataDirFlag }, (opts) =>
  Effect.gen(function* () {
    const config = yield* Config.make(
      toFlags({ host: Option.none(), port: Option.none(), dataDir: opts.dataDir }),
    );
    yield* Console.log(Redacted.value(config.token));
  }),
).pipe(
  Command.withDescription(
    "Print the owner token (stays on this machine; apps pair with Request access instead).",
  ),
);

/** Talks to the running gateway on this host with the owner token. */
const adminCall = (
  path: string,
  opts: { port: Option.Option<number>; dataDir: Option.Option<string> },
  body?: unknown,
) =>
  Effect.gen(function* () {
    const config = yield* Config.make(
      toFlags({ host: Option.none(), port: opts.port, dataDir: opts.dataDir }),
    );
    const res = yield* Effect.tryPromise(() =>
      fetch(`http://127.0.0.1:${config.port}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          authorization: `Bearer ${Redacted.value(config.token)}`,
          "content-type": "text/plain",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }).then(async (r) => ({ status: r.status, json: (await r.json()) as any })),
    );
    return res;
  });

const codeArg = Argument.String("code").pipe(
  Argument.withDescription("The code shown on the device"),
);

const pairList = Command.make("list", { port: portFlag, dataDir: dataDirFlag }, (opts) =>
  Effect.gen(function* () {
    const res = yield* adminCall("/api/pair/pending", opts);
    const pending = res.json as Array<{
      code: string;
      name: string;
      from: string;
      expiresAt: number;
    }>;
    if (!Array.isArray(pending) || pending.length === 0)
      return yield* Console.log("No pending pairing requests.");
    for (const p of pending)
      yield* Console.log(
        `${p.code.slice(0, 3)}-${p.code.slice(3)}  ${p.name}  (from ${p.from}, expires in ${Math.max(0, Math.round((p.expiresAt - Date.now()) / 60000))} min)`,
      );
  }),
).pipe(Command.withDescription("Show devices waiting for approval."));

const pairApprove = Command.make(
  "approve",
  { code: codeArg, port: portFlag, dataDir: dataDirFlag },
  (opts) =>
    Effect.gen(function* () {
      const res = yield* adminCall("/api/pair/approve", opts, { code: opts.code });
      yield* Console.log(
        res.status === 200 ? `Approved "${res.json.name}".` : `Not approved: ${res.json.error}`,
      );
    }),
).pipe(Command.withDescription("Approve a device by the code it shows."));

const pairDeny = Command.make(
  "deny",
  { code: codeArg, port: portFlag, dataDir: dataDirFlag },
  (opts) =>
    Effect.gen(function* () {
      const res = yield* adminCall("/api/pair/deny", opts, { code: opts.code });
      yield* Console.log(res.status === 200 ? "Denied." : `Not found: ${res.json.error}`);
    }),
).pipe(Command.withDescription("Deny a pairing request."));

const ownerConfig = (opts: { port: Option.Option<number>; dataDir: Option.Option<string> }) =>
  Config.make(toFlags({ host: Option.none(), port: opts.port, dataDir: opts.dataDir }));

const pair = Command.make("pair", { port: portFlag, dataDir: dataDirFlag }, (opts) =>
  Effect.gen(function* () {
    const config = yield* ownerConfig(opts);
    yield* Effect.promise(() =>
      pairWatch({ port: config.port, ownerToken: Redacted.value(config.token) }),
    );
  }),
).pipe(
  Command.withDescription(
    "Wait for an app to click Request access, then approve it here. Subcommands: list, approve, deny.",
  ),
  Command.withSubcommands([pairList, pairApprove, pairDeny]),
);

const doctorCmd = Command.make("doctor", {}, () => Effect.promise(() => doctor())).pipe(
  Command.withDescription("Check agents, computer control and remote access, with fixes."),
);

const setupCmd = Command.make(
  "setup",
  {
    port: portFlag,
    dataDir: dataDirFlag,
    yes: Flag.Boolean("yes").pipe(
      Flag.withDescription("Accept every step without asking."),
      Flag.withDefault(false),
    ),
    noService: Flag.Boolean("no-service").pipe(
      Flag.withDescription("Don't install the background service."),
      Flag.withDefault(false),
    ),
    noTailscale: Flag.Boolean("no-tailscale").pipe(
      Flag.withDescription("Don't set up Tailscale Serve."),
      Flag.withDefault(false),
    ),
    tailscalePort: Flag.Int("tailscale-port").pipe(
      Flag.withDescription("HTTPS port for Tailscale Serve (default 8448)."),
      Flag.optional,
    ),
  },
  (opts) =>
    Effect.gen(function* () {
      const config = yield* ownerConfig(opts);
      yield* Effect.promise(() =>
        setup({
          port: config.port,
          dataDir: Option.getOrUndefined(opts.dataDir),
          yes: opts.yes,
          service: !opts.noService,
          tailscale: !opts.noTailscale,
          tailscalePort: Option.getOrElse(opts.tailscalePort, () => 8448),
          ownerToken: Redacted.value(config.token),
        }),
      );
    }),
).pipe(
  Command.withDescription(
    "First-run setup: check everything, keep the gateway running, share it on your tailnet, pair a device.",
  ),
);

const mcpComputer = Command.make(
  "mcp-computer",
  {
    bot: Flag.String("bot").pipe(Flag.optional),
    desktop: Flag.String("desktop").pipe(Flag.optional),
    gateway: Flag.String("gateway").pipe(Flag.optional),
    dataDir: dataDirFlag,
  },
  (opts) =>
    Effect.promise(() => {
      const bot = Option.getOrUndefined(opts.bot);
      return runComputerMcpServer(
        bot
          ? {
              botId: bot,
              desktop: Option.getOrUndefined(opts.desktop) === "own" ? "own" : "mine",
              gateway:
                Option.getOrUndefined(opts.gateway) || process.env.OPEN_BOT_GATEWAY_URL || "",
              dataDir:
                Option.getOrUndefined(opts.dataDir) ||
                process.env.OPEN_BOT_HOME ||
                `${process.env.HOME ?? ""}/.open-bot`,
            }
          : undefined,
      );
    }),
).pipe(
  Command.withDescription("Stdio MCP server with computer-use tools (launched by the bots' CLIs)."),
);

const mcpMemory = Command.make(
  "mcp-memory",
  {
    bot: Flag.String("bot"),
    thread: Flag.String("thread").pipe(Flag.optional),
    dataDir: dataDirFlag,
    gateway: Flag.String("gateway").pipe(Flag.optional),
  },
  (opts) =>
    Effect.promise(() =>
      runMemoryMcpServer(
        opts.bot,
        Option.getOrUndefined(opts.dataDir) ||
          process.env.OPEN_BOT_HOME ||
          `${process.env.HOME ?? ""}/.open-bot`,
        Option.getOrUndefined(opts.gateway) || process.env.OPEN_BOT_GATEWAY_URL || "",
        Option.getOrUndefined(opts.thread) ?? "",
      ),
    ),
).pipe(
  Command.withDescription(
    "Stdio MCP server with a bot's long-term memory tools (launched by the bots' CLIs).",
  ),
);

const cli = Command.make("open-bot-gateway").pipe(
  Command.withDescription("open-bot: your own agent gateway."),
  Command.withSubcommands([setupCmd, serve, doctorCmd, pair, token, mcpComputer, mcpMemory]),
);

Command.run(cli, { version: BUILD.version }).pipe(
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
