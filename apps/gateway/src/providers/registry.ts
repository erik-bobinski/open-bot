import type { AgentUsage, ProviderKind, ProviderStatus } from "@open-bot/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";

import type { AgentAdapter } from "./adapter.ts";
import { antigravityAdapter } from "./antigravity.ts";
import { claudeAdapter } from "./claude.ts";
import { codexAdapter } from "./codex.ts";

export interface ProviderRegistryShape {
  readonly adapter: (kind: ProviderKind) => AgentAdapter;
  /** Cached; probing spawns each CLI (no tokens spent) so it's not free. */
  readonly statuses: (refresh: boolean) => Effect.Effect<ReadonlyArray<ProviderStatus>>;
  /** Each agent's limits and token use (cached for a minute: it spawns the CLIs). */
  readonly usage: Effect.Effect<ReadonlyArray<AgentUsage>>;
}

export class ProviderRegistry extends Context.Service<ProviderRegistry, ProviderRegistryShape>()(
  "open-bot/ProviderRegistry",
) {}

const ADAPTERS: Record<ProviderKind, AgentAdapter> = {
  codex: codexAdapter,
  claude: claudeAdapter,
  antigravity: antigravityAdapter,
};

const probeOne = (adapter: AgentAdapter) =>
  Effect.promise(() =>
    adapter.probe().catch((e: unknown): ProviderStatus => ({
      kind: adapter.kind,
      label: adapter.label,
      installed: false,
      version: null,
      authenticated: null,
      detail: `probe crashed: ${String(e)}`,
      models: [],
    })),
  ).pipe(
    Effect.timeoutOrElse({
      duration: "30 seconds",
      orElse: () =>
        Effect.succeed<ProviderStatus>({
          kind: adapter.kind,
          label: adapter.label,
          installed: true,
          version: null,
          authenticated: null,
          detail: "probe timed out",
          models: [],
        }),
    }),
  );

/** How often the cached statuses (installed, signed in, models) are re-read in the background. */
export const REPROBE_EVERY = "15 minutes";

export const make = Effect.gen(function* () {
  const cache = yield* Ref.make<ReadonlyArray<ProviderStatus> | null>(null);
  const probeAll = Effect.forEach(Object.values(ADAPTERS), probeOne, {
    concurrency: "unbounded",
  }).pipe(
    Effect.tap((s) => Ref.set(cache, s)),
    Effect.withSpan("ProviderRegistry.probeAll"),
  );
  // Warm the cache in the background so the first UI open is instant, then keep it current: the
  // CLIs update themselves and bring new models (and logins change) while the gateway runs.
  yield* Effect.forkDetach(
    probeAll.pipe(Effect.repeat(Schedule.spaced(REPROBE_EVERY)), Effect.ignore),
  );

  const usageCache = yield* Ref.make<{ at: number; value: ReadonlyArray<AgentUsage> } | null>(null);
  const readUsage = Effect.forEach(
    Object.values(ADAPTERS),
    (adapter) =>
      Effect.promise((): Promise<AgentUsage> =>
        adapter.usage
          ? adapter.usage().catch((e: unknown) => ({
              kind: adapter.kind,
              label: adapter.label,
              plan: null,
              windows: [],
              daily: [],
              note: String((e as Error)?.message ?? e),
            }))
          : Promise.resolve({
              kind: adapter.kind,
              label: adapter.label,
              plan: null,
              windows: [],
              daily: [],
              note: `${adapter.label} doesn't report its limits.`,
            }),
      ).pipe(
        Effect.timeoutOrElse({
          duration: "30 seconds",
          orElse: () =>
            Effect.succeed({
              kind: adapter.kind,
              label: adapter.label,
              plan: null,
              windows: [],
              daily: [],
              note: "Timed out asking for its limits.",
            } satisfies AgentUsage),
        }),
      ),
    { concurrency: "unbounded" },
  );

  return ProviderRegistry.of({
    usage: Effect.gen(function* () {
      const cached = yield* Ref.get(usageCache);
      if (cached && Date.now() - cached.at < 60_000) return cached.value;
      const value = yield* readUsage;
      yield* Ref.set(usageCache, { at: Date.now(), value });
      return value;
    }),
    adapter: (kind) => ADAPTERS[kind],
    statuses: (refresh) =>
      Effect.gen(function* () {
        const cached = yield* Ref.get(cache);
        if (cached && !refresh) return cached;
        return yield* probeAll;
      }),
  });
});

export const layer = Layer.effect(ProviderRegistry, make);
