import * as NodeOS from "node:os";

import { GatewayError, GatewayRpcs, NotFoundError, understood } from "@open-bot/contracts";
import * as Effect from "effect/Effect";

import * as Stream from "effect/Stream";

import { checkApp } from "./apps.ts";
import { Attachments } from "./attachments.ts";
import { agentEnv } from "./providers/process.ts";
import { Computer } from "./computer.ts";
import { Desktops } from "./desktops/desktops.ts";
import { MINE, setUserControl } from "./desktopLocks.ts";
import { launchCommand } from "./launchApps.ts";
import { GatewayConfig } from "./config.ts";
import { Orchestrator } from "./orchestrator.ts";
import { Pairing } from "./pairing.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { Store } from "./store.ts";
import { Terminals } from "./terminal.ts";
import { Vault } from "./vault.ts";
import { setTrack, trackOf, updatesOf } from "./releases/updates.ts";
import { BUILD } from "./version.ts";

/** Thin mapping from the wire contract to services. All logic lives in the services. */
export const layer = GatewayRpcs.toLayer(
  Effect.gen(function* () {
    const config = yield* GatewayConfig;
    const orchestrator = yield* Orchestrator;
    const registry = yield* ProviderRegistry;
    const computer = yield* Computer;
    const terminals = yield* Terminals;
    const pairing = yield* Pairing;
    const desktops = yield* Desktops;
    const store = yield* Store;
    const attachments = yield* Attachments;
    const vault = yield* Vault;
    const needBot = (botId: string) =>
      Effect.flatMap(store.getBot(botId), (bot) =>
        bot ? Effect.succeed(bot) : Effect.fail(new NotFoundError({ entity: "bot", id: botId })),
      );

    return GatewayRpcs.of({
      "server.getInfo": () =>
        Effect.succeed({
          name: "open-bot",
          ...BUILD,
          hostname: NodeOS.hostname(),
          platform: `${NodeOS.platform()} ${NodeOS.arch()}`,
          defaultCwd: config.defaultCwd,
          botDesktops: {
            available: desktops.availability.ok,
            detail: desktops.availability.detail,
          },
          search: true,
          ...(trackOf(config.dataDir) ? { track: trackOf(config.dataDir)! } : {}),
        }),
      "updates.get": () => Effect.sync(() => updatesOf(config.dataDir)),
      "updates.setTrack": ({ track }) => setTrack(config.dataDir, track),
      "providers.list": ({ refresh }) => registry.statuses(refresh),

      "activity.subscribe": () => orchestrator.activity,
      "bots.create": ({ input }) => orchestrator.createBot(input),
      "bots.update": ({ botId, input }) => orchestrator.updateBot(botId, input),
      "bots.delete": ({ botId }) =>
        orchestrator.deleteBot(botId).pipe(Effect.tap(() => desktops.remove(botId))),
      "desktops.copy": ({ botId, fromBotId }) =>
        Effect.gen(function* () {
          for (const id of [botId, fromBotId])
            if (!(yield* store.getBot(id))) return yield* new NotFoundError({ entity: "bot", id });
          yield* desktops.replace(botId, fromBotId);
        }),
      "desktops.reset": ({ botId }) =>
        Effect.gen(function* () {
          if (!(yield* store.getBot(botId)))
            return yield* new NotFoundError({ entity: "bot", id: botId });
          yield* desktops.replace(botId, null);
        }),

      "groups.subscribe": () => orchestrator.groups,
      "groups.create": ({ input }) => orchestrator.createGroup(input),
      "groups.update": ({ groupId, input }) => orchestrator.updateGroup(groupId, input),
      "groups.delete": ({ groupId }) => orchestrator.deleteGroup(groupId),

      "threads.create": ({ botId, title }) => orchestrator.createThread(botId, title),
      "threads.delete": ({ threadId }) => orchestrator.deleteThread(threadId),
      "threads.subscribe": ({ threadId, afterSeq, tail, knows }) =>
        orchestrator
          .subscribe(threadId, afterSeq, tail)
          .pipe(
            Stream.filter(
              (item) => item._tag !== "Event" || understood(item.envelope.event, knows),
            ),
          ),
      "threads.history": ({ threadId, beforeSeq, limit, knows }) =>
        orchestrator.history(threadId, beforeSeq, Math.min(Math.max(limit, 1), 2000)).pipe(
          Effect.map((page) => ({
            ...page,
            events: page.events.filter(({ event }) => understood(event, knows)),
          })),
        ),
      "threads.search": ({ query }) => store.search(query),
      "threads.react": ({ threadId, itemId, emoji }) => orchestrator.react(threadId, itemId, emoji),
      "threads.send": ({ threadId, id, text, attachments, citations }) =>
        orchestrator.send(threadId, text, attachments ?? [], citations ?? [], id ? { id } : {}),
      "threads.interrupt": ({ threadId }) => orchestrator.interrupt(threadId),
      "threads.provideSecret": ({ threadId, requestId, values }) =>
        orchestrator.provideSecret(threadId, requestId, values),
      "threads.respondApproval": ({ threadId, requestId, decision }) =>
        orchestrator.respondApproval(threadId, requestId, decision),

      "computer.getInfo": () => computer.info,
      // `desktop` names a bot's own desktop; without it, the host's live desktop.
      "computer.screen": (req) =>
        req.desktop === undefined
          ? computer.screen(req)
          : Stream.unwrap(
              Effect.gen(function* () {
                const own = yield* desktops.computerFor(req.desktop!);
                const release = desktops.watch(req.desktop!);
                return own.screen(req).pipe(Stream.ensuring(Effect.sync(release)));
              }),
            ),
      "computer.input": ({ action, desktop }) =>
        desktop === undefined
          ? computer.input(action)
          : desktops.computerFor(desktop).pipe(Effect.flatMap((own) => own.input(action))),
      "crons.list": ({ botId }) => orchestrator.listCrons(botId),
      "crons.setActive": ({ cronId, active }) => orchestrator.setCronActive(cronId, active),
      "crons.test": ({ cronId }) => orchestrator.testCron(cronId),
      "crons.delete": ({ cronId }) => orchestrator.deleteCron(cronId),
      "memory.list": ({ botId }) => needBot(botId).pipe(Effect.andThen(store.listMemories(botId))),
      "memory.save": ({ botId, body, shared }) =>
        needBot(botId).pipe(Effect.andThen(store.saveMemory(botId, body, shared))),
      "memory.update": ({ botId, id, body }) =>
        needBot(botId).pipe(Effect.andThen(store.updateMemory(botId, id, body))),
      "memory.forget": ({ botId, id }) =>
        needBot(botId).pipe(Effect.andThen(store.forgetMemory(botId, id))),
      "usage.get": () =>
        Effect.gen(function* () {
          const agents = yield* registry.usage;
          const since = new Date();
          since.setHours(0, 0, 0, 0);
          since.setDate(since.getDate() - 13);
          const rows = yield* store.turnsByBotDay(since.getTime());
          const byBot = new Map<string, Array<{ date: string; turns: number }>>();
          for (const r of rows) {
            const list = byBot.get(r.botId) ?? [];
            list.push({ date: r.date, turns: r.turns });
            byBot.set(r.botId, list);
          }
          return { agents, bots: [...byBot].map(([botId, days]) => ({ botId, days })) };
        }),
      "apps.list": () => store.listApps,
      "apps.save": ({ id, input }) =>
        Effect.gen(function* () {
          if (!input.name.trim())
            return yield* new GatewayError({ message: "Give the app a name." });
          if (input.transport === "stdio" && !input.command.trim())
            return yield* new GatewayError({ message: "Enter the command that starts it." });
          if (input.transport === "http" && !/^https?:\/\//.test(input.url.trim()))
            return yield* new GatewayError({ message: "Enter its http(s) URL." });
          return yield* store.saveApp(id, {
            ...input,
            name: input.name.trim(),
            command: input.command.trim(),
            args: input.args.map((a) => a.trim()).filter(Boolean),
            url: input.url.trim(),
            env: Object.fromEntries(Object.entries(input.env).filter(([k, v]) => k && v)),
            headers: Object.fromEntries(Object.entries(input.headers).filter(([k, v]) => k && v)),
          });
        }),
      "apps.delete": ({ id }) => store.deleteApp(id),
      "apps.check": ({ id }) =>
        Effect.gen(function* () {
          const app = (yield* store.listApps).find((a) => a.id === id);
          if (!app) return yield* new NotFoundError({ entity: "app", id });
          return yield* Effect.promise(() => checkApp(app, agentEnv()));
        }),
      "vault.list": () => vault.list,
      "vault.save": ({ id, input }) => vault.save(id, input),
      "vault.delete": ({ id }) => vault.delete(id),
      "vault.reveal": ({ id }) => vault.reveal(id),
      "library.list": ({ botId }) =>
        Effect.gen(function* () {
          if (store.groups.get(botId)) return yield* attachments.list(botId);
          yield* needBot(botId);
          const threads = (yield* store.listThreads).filter((t) => t.botId === botId);
          const lists = yield* Effect.forEach(threads, (t) => attachments.list(t.id));
          return lists.flat().sort((a, b) => b.addedAt - a.addedAt);
        }),
      "settings.get": () => store.getSettings,
      "settings.update": ({ settings }) => store.setSettings(settings),
      "computer.control": ({ active, desktop }) =>
        Effect.sync(() => setUserControl(desktop ?? MINE, active)),
      "computer.openApp": ({ app, desktop }) =>
        Effect.gen(function* () {
          const command = launchCommand(app, desktop === undefined ? "host" : "desktop");
          if (!command)
            return yield* new GatewayError({
              message: `No ${app} app is installed on the gateway.`,
            });
          const target = desktop === undefined ? computer : yield* desktops.computerFor(desktop);
          yield* target.launch(command);
        }),
      "computer.desktopInfo": ({ botId }) =>
        Effect.gen(function* () {
          if (!(yield* store.getBot(botId)))
            return yield* new NotFoundError({ entity: "bot", id: botId });
          return yield* (yield* desktops.computerFor(botId)).info;
        }),

      "terminal.start": (open) => terminals.start(open),
      "terminal.write": ({ terminalId, data }) => terminals.write(terminalId, data),
      "terminal.resize": ({ terminalId, cols, rows }) => terminals.resize(terminalId, cols, rows),

      "devices.list": () => pairing.devices,
      "devices.revoke": ({ deviceId }) => pairing.revoke(deviceId),
      "pairing.pending": () => pairing.pending,
      "pairing.approve": ({ code }) =>
        pairing
          .approve(code)
          .pipe(
            Effect.flatMap((device) =>
              device
                ? Effect.succeed(device)
                : Effect.fail(new NotFoundError({ entity: "pairing request", id: code })),
            ),
          ),
      "pairing.deny": ({ code }) =>
        pairing
          .deny(code)
          .pipe(
            Effect.flatMap((ok) =>
              ok
                ? Effect.void
                : Effect.fail(new NotFoundError({ entity: "pairing request", id: code })),
            ),
          ),
    });
  }),
);
