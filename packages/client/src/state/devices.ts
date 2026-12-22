import type { PairedDevice, PairingRequest } from "@open-bot/contracts";
import { useCallback, useEffect, useState } from "react";

import { call } from "../rpc/gateway.ts";
import { useIsConnected } from "../rpc/hooks.ts";
import { probeAuth } from "../rpc/probe.ts";
import type { ConnectionSettings } from "../rpc/settings.ts";
import { useConnection } from "./connection.ts";

/** Polls pending pairing requests while connected (cheap: in-memory on the gateway). */
export function usePendingPairings(intervalMs: number, enabled = true) {
  const connected = useIsConnected();
  const [pending, setPending] = useState<ReadonlyArray<PairingRequest>>([]);
  const refresh = useCallback(async () => {
    try {
      setPending(await call((c) => c["pairing.pending"]()));
    } catch {
      // offline: keep the last list
    }
  }, []);
  useEffect(() => {
    if (!connected || !enabled) return;
    const first = setTimeout(() => void refresh(), 0);
    const t = setInterval(() => void refresh(), intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [connected, enabled, intervalMs, refresh]);
  return { pending, refresh };
}

const touchedBetween = (
  before: ReadonlyArray<PairedDevice>,
  after: ReadonlyArray<PairedDevice>,
): ReadonlyArray<PairedDevice> =>
  after.filter((d) => {
    const was = before.find((b) => b.id === d.id)?.lastSeenAt ?? -1;
    return d.lastSeenAt !== null && d.lastSeenAt > was;
  });

const known = new WeakMap<ConnectionSettings, string>();

/**
 * Which paired device is this one. The protocol doesn't say, so authenticate once over HTTP
 * (the gateway stamps the token's device as seen) and see whose `lastSeenAt` moved. Clock-free;
 * a tie (another device connected in the same instant) is broken by name, else unknown.
 * `null` when this client uses the owner token or can't tell. Cached per connection settings.
 */
export async function findThisDevice(deviceName?: string): Promise<string | null> {
  const settings = useConnection.getState().settings;
  if (!settings) return null;
  const cached = known.get(settings);
  if (cached) return cached;
  const before = await call((c) => c["devices.list"]());
  if ((await probeAuth(settings)).kind !== "ok") return null;
  const after = await call((c) => c["devices.list"]());
  const touched = touchedBetween(before, after);
  const byName = deviceName ? touched.filter((d) => d.name === deviceName) : [];
  const pick = touched.length === 1 ? touched[0] : byName.length === 1 ? byName[0] : undefined;
  const id = pick?.id ?? null;
  if (id) known.set(settings, id);
  return id;
}
