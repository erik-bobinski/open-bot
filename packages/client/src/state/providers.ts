import type { Bot, ProviderStatus } from "@open-bot/contracts";
import { useEffect } from "react";
import { create } from "zustand";

import { providerLabel, runtimeModeInfo } from "../labels.ts";
import { call } from "../rpc/gateway.ts";
import { useConnection } from "./connection.ts";

interface ProvidersState {
  readonly list: ReadonlyArray<ProviderStatus> | null;
  readonly loading: boolean;
  readonly error: string | null;
}

/** `providers.list`, cached for the session (bot forms and Settings share it). */
export const useProviders = create<ProvidersState>(() => ({
  list: null,
  loading: false,
  error: null,
}));

let inflight: Promise<ReadonlyArray<ProviderStatus> | null> | null = null;

// Another gateway has its own agents and models.
useConnection.subscribe((now, before) => {
  if (now.settings?.url === before.settings?.url) return;
  inflight = null;
  useProviders.setState({ list: null, loading: false, error: null });
});

export function loadProviders(refresh = false): Promise<ReadonlyArray<ProviderStatus> | null> {
  const { list } = useProviders.getState();
  if (!refresh && list) return Promise.resolve(list);
  if (inflight && !refresh) return inflight;
  useProviders.setState({ loading: true, error: null });
  const run = call((c) => c["providers.list"]({ refresh }))
    .then((next) => {
      if (inflight === run) useProviders.setState({ list: next, loading: false });
      return next;
    })
    .catch((e: unknown) => {
      if (inflight !== run) return null;
      useProviders.setState({ loading: false, error: e instanceof Error ? e.message : String(e) });
      return null;
    })
    .finally(() => {
      if (inflight === run) inflight = null;
    });
  inflight = run;
  return run;
}

/**
 * Show the session's list right away, then fetch the gateway's current one (no re-probe; it keeps
 * its own copy fresh). For screens that offer models, so a model the CLI just gained shows up.
 */
export function revalidateProviders(): void {
  if (!useProviders.getState().list) {
    void loadProviders();
    return;
  }
  void call((c) => c["providers.list"]({ refresh: false }))
    .then((next) => useProviders.setState({ list: next, error: null }))
    .catch(() => {
      // Keep showing what we have.
    });
}

/** A pinned model its provider no longer lists: "claude-opus-5-5" → "Claude Opus 5.5". */
export const pinnedModelLabel = (id: string): string =>
  id.replace(
    /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/,
    (_, family: string, major, minor) =>
      `Claude ${family[0]!.toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}`,
  );

export const providerUsable = (p: ProviderStatus | undefined): boolean =>
  p !== undefined && p.installed && p.authenticated !== false;

/**
 * Human name of the model a bot actually runs: its pinned model's label, or what the provider's
 * "Default" resolves to. Loads the provider list on first use.
 */
export function useModelLabel(provider: ProviderStatus["kind"], model: string | null): string {
  const list = useProviders((s) => s.list);
  useEffect(() => {
    if (!list) void loadProviders();
  }, [list]);
  const models = list?.find((p) => p.kind === provider)?.models ?? [];
  if (model) return models.find((m) => m.id === model)?.label ?? pinnedModelLabel(model);
  const fallback = models.find((m) => m.isDefault);
  return fallback ? fallback.label : "Default model";
}

export function useBotModelSummary(bot: Pick<Bot, "provider" | "model" | "runtimeMode">): string {
  const model = useModelLabel(bot.provider, bot.model);
  const provider = providerLabel[bot.provider];
  const modelName = model.startsWith(`${provider} `) ? model.slice(provider.length + 1) : model;
  return `${provider} · ${modelName} · ${runtimeModeInfo[bot.runtimeMode].short}`;
}
