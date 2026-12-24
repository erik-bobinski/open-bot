/**
 * Whether this release can run on your data, tried before the gateway moves to it:
 *
 *   node <release>/apps/gateway/src/releases/trial.ts <dataDir>
 *
 * Starts this release's gateway on a copy of the database and opens every bot, chat and list the way
 * an app would. That catches a release that doesn't start, and going back to one that can't read what
 * a newer one has written. On the copy, crons and desktops are off, so nothing runs twice. Exits 1
 * and says why when it doesn't work.
 */
import * as NodeChild from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { GatewayRpcs, LATER_EVENTS, PROTOCOL_VERSION } from "@open-bot/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

const source = NodePath.resolve(process.argv[2] ?? "");
const copy = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-trial-"));

const copyData = () => {
  const from = new DatabaseSync(NodePath.join(source, "gateway.sqlite"), { readOnly: true });
  from.prepare("VACUUM INTO ?").run(NodePath.join(copy, "gateway.sqlite"));
  from.close();
  const db = new DatabaseSync(NodePath.join(copy, "gateway.sqlite"));
  for (const quiet of [
    "UPDATE crons SET active = 0",
    "UPDATE bots SET keep_desktop_running = 0",
    "UPDATE devices SET push_token = NULL",
  ])
    try {
      db.exec(quiet);
    } catch {
      // The data is from before that column.
    }
  db.close();
};

const freePort = () =>
  new Promise<number>((done) => {
    const server = NodeNet.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as NodeNet.AddressInfo;
      server.close(() => done(port));
    });
  });

const readEverything = (port: number, token: string) =>
  Effect.gen(function* () {
    const client = yield* RpcClient.make(GatewayRpcs);
    yield* client["server.getInfo"]();
    const roster = yield* client["activity.subscribe"]().pipe(Stream.take(1), Stream.runCollect);
    const groups = yield* client["groups.subscribe"]().pipe(Stream.take(1), Stream.runCollect);
    const bots = roster.flatMap((e) => (e._tag === "Snapshot" ? e.bots : []));
    const chats = [
      ...roster.flatMap((e) => (e._tag === "Snapshot" ? e.threads : [])),
      ...groups.flatMap((e) => (e._tag === "GroupsSnapshot" ? e.groups : [])),
    ];
    yield* Effect.forEach(
      chats,
      ({ id }) =>
        client["threads.subscribe"]({ threadId: id, afterSeq: 0, knows: LATER_EVENTS }).pipe(
          Stream.takeUntil((item) => item._tag === "Synchronized"),
          Stream.runDrain,
        ),
      { concurrency: 4 },
    );
    yield* Effect.forEach(bots, ({ id }) =>
      Effect.all([
        client["crons.list"]({ botId: id }),
        client["memory.list"]({ botId: id }),
        client["library.list"]({ botId: id }),
      ]),
    );
    yield* client["apps.list"]();
    yield* client["settings.get"]();
    yield* client["devices.list"]();
    return `${bots.length} bots and ${chats.length} chats`;
  }).pipe(
    Effect.scoped,
    Effect.provide(
      RpcClient.layerProtocolSocket().pipe(
        Layer.provide(
          Socket.layerWebSocket(
            `ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}&v=${PROTOCOL_VERSION}`,
          ),
        ),
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
        Layer.provide(RpcSerialization.layerJson),
      ),
    ),
    Effect.timeout("60 seconds"),
  );

const run = async () => {
  copyData();
  const port = await freePort();
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("OPEN_BOT_")),
  );
  const log = NodePath.join(copy, "gateway.log");
  const gateway = NodeChild.spawn(
    process.execPath,
    [
      NodePath.resolve(import.meta.dirname, "../bin.ts"),
      "serve",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--data-dir",
      copy,
    ],
    { env, stdio: ["ignore", NodeFS.openSync(log, "w"), NodeFS.openSync(log, "a")] },
  );
  const gone = new Promise<void>((done) => gateway.once("exit", () => done()));
  try {
    let up = false;
    for (let i = 0; i < 300 && !up && gateway.exitCode === null; i++) {
      await new Promise((done) => setTimeout(done, 100));
      up = await fetch(`http://127.0.0.1:${port}/health`).then(
        (r) => r.ok,
        () => false,
      );
    }
    if (!up) {
      const said = NodeFS.readFileSync(log, "utf8").trim().split("\n");
      // The error itself, rather than where in the code it was.
      const why = said.find((line) => /^\s*(\w+: )?\w*Error\b.*:/.test(line)) ?? said.at(-1) ?? "";
      throw new Error(`It didn't start on a copy of your data: ${why.trim()}`);
    }
    const token = NodeFS.readFileSync(NodePath.join(copy, "token"), "utf8").trim();
    const read = await Effect.runPromiseExit(readEverything(port, token));
    if (Exit.isFailure(read))
      throw new Error(
        `It couldn't read a copy of your data: ${Cause.pretty(read.cause).split("\n")[0]}`,
      );
    console.log(`Runs on your data: ${read.value}.`);
  } finally {
    gateway.kill();
    await gone;
  }
};

let failed = false;
try {
  await run();
} catch (error) {
  failed = true;
  console.error((error as Error).message);
} finally {
  NodeFS.rmSync(copy, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
