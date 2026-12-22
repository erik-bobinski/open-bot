import type { PairedDevice, PairingRequest } from "@open-bot/contracts";
import { call } from "@open-bot/client/rpc/gateway";
import { formatCode } from "@open-bot/client/rpc/pairing";
import { relativeTime, shortTimeUntil } from "@open-bot/client/lib/time";
import { useIsConnected } from "@open-bot/client/rpc/hooks";
import { usePendingPairings } from "@open-bot/client/state/devices";
import * as Haptics from "expo-haptics";
import { Laptop, Smartphone, Tablet } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { Button, GroupLabel, Icon, Row, RowCard, Spinner, Text } from "../../components/ui.tsx";
import { Note, SettingsPage, Tag } from "./parts.tsx";
import { thisDevice } from "./session.ts";

const shortDate = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

const deviceIcon = (name: string) =>
  /ipad|tablet/i.test(name)
    ? Tablet
    : /iphone|phone|android|pixel/i.test(name)
      ? Smartphone
      : Laptop;

const success = () => {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
};

/**
 * Pending pairing requests with Approve / Deny (web's "Waiting for approval" rows), laid out for
 * a phone: who's asking, the code to compare in large type, and two full-width buttons.
 */
export function PendingRequests({
  pending,
  onSettled,
}: {
  pending: ReadonlyArray<PairingRequest>;
  onSettled: () => Promise<unknown>;
}) {
  const connected = useIsConnected();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = async (key: string, f: () => Promise<unknown>, done?: () => void) => {
    setBusy(key);
    setError(null);
    try {
      await f();
      done?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await onSettled();
      setBusy(null);
    }
  };
  return (
    <>
      {error ? (
        <Note error className="mb-2">
          {error}
        </Note>
      ) : null}
      <RowCard>
        {pending.map((p) => (
          <View key={p.code} className="gap-3 px-4 py-3.5" accessibilityLiveRegion="polite">
            <View className="flex-row items-center gap-3">
              <View className="size-10 items-center justify-center rounded-xl bg-panel">
                <Icon icon={deviceIcon(p.name)} />
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-[16px] leading-5 font-medium" numberOfLines={1}>
                  {p.name}
                </Text>
                <Text className="mt-0.5 text-[14px] leading-[20px] text-ink-60" numberOfLines={2}>
                  From {p.from} · expires {shortTimeUntil(p.expiresAt)}
                </Text>
              </View>
            </View>
            <View className="flex-row items-center justify-between rounded-xl bg-panel px-3.5 py-2.5">
              <Text className="text-[14px] text-ink-60">Code</Text>
              <Text
                selectable
                accessibilityLabel={`Code ${p.code.split("").join(" ")}`}
                className="font-mono text-[22px] leading-7 font-semibold tracking-[2px]"
              >
                {formatCode(p.code)}
              </Text>
            </View>
            <View className="flex-row gap-2">
              <Button
                variant="tonal"
                className="flex-1"
                disabled={!connected || busy !== null}
                loading={busy === `deny:${p.code}`}
                accessibilityLabel={`Deny ${p.name}`}
                onPress={() =>
                  void act(`deny:${p.code}`, () => call((c) => c["pairing.deny"]({ code: p.code })))
                }
              >
                Deny
              </Button>
              <Button
                variant="primary"
                className="flex-1"
                disabled={!connected || busy !== null}
                loading={busy === `approve:${p.code}`}
                accessibilityLabel={`Approve ${p.name}`}
                onPress={() =>
                  void act(
                    `approve:${p.code}`,
                    () => call((c) => c["pairing.approve"]({ code: p.code })),
                    success,
                  )
                }
              >
                Approve
              </Button>
            </View>
          </View>
        ))}
      </RowCard>
    </>
  );
}

export function DevicesSection() {
  const connected = useIsConnected();
  const { pending, refresh } = usePendingPairings(2500);
  const [devices, setDevices] = useState<ReadonlyArray<PairedDevice> | null>(null);
  const [self, setSelf] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadDevices = useCallback(async () => {
    try {
      setDevices(await call((c) => c["devices.list"]()));
      setListError(null);
    } catch (e) {
      setListError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    const initial = setTimeout(() => void loadDevices(), 0);
    void thisDevice()
      .catch(() => null)
      .then((id) => {
        if (!cancelled) setSelf(id);
      });
    return () => {
      cancelled = true;
      clearTimeout(initial);
    };
  }, [connected, loadDevices]);

  // A request that disappears was approved (here or elsewhere): show the new device.
  const codes = pending.map((p) => p.code).join(",");
  const lastCodes = useRef("");
  useEffect(() => {
    const now = codes.split(",");
    const gone = lastCodes.current.split(",").some((c) => c !== "" && !now.includes(c));
    lastCodes.current = codes;
    if (gone && connected) void loadDevices();
  }, [codes, connected, loadDevices]);

  const reload = () => Promise.all([refresh(), loadDevices()]);

  const revoke = async (device: PairedDevice) => {
    setBusy(device.id);
    setError(null);
    try {
      await call((c) => c["devices.revoke"]({ deviceId: device.id }));
      setConfirmRevoke(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const sorted = devices
    ? [...devices].sort((a, b) => Number(b.id === self) - Number(a.id === self))
    : null;

  return (
    <SettingsPage
      title="Devices"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void reload().finally(() => setRefreshing(false));
      }}
    >
      <Note className="mt-2 mb-4">
        A new device taps <Text className="text-[14px] text-ink">Request access</Text> and shows a
        code. Approve it here only if the code matches what that device shows.
      </Note>
      {error ? (
        <Note error className="mb-3">
          {error}
        </Note>
      ) : null}
      <GroupLabel first>Waiting for approval</GroupLabel>
      {pending.length === 0 ? (
        <RowCard>
          <Row title="No requests" description="Requests expire after 10 minutes." />
        </RowCard>
      ) : (
        <PendingRequests pending={pending} onSettled={reload} />
      )}
      <GroupLabel>Paired devices</GroupLabel>
      {listError ? (
        <View className="mb-2 flex-row items-center gap-2">
          <Note error className="flex-1">
            {listError}
          </Note>
          <Button size="sm" onPress={() => void reload()} disabled={!connected}>
            Try again
          </Button>
        </View>
      ) : null}
      <RowCard>
        {sorted === null ? (
          connected && !listError ? (
            <View className="items-center py-6">
              <Spinner />
            </View>
          ) : (
            <Row title="Paired devices unavailable" />
          )
        ) : sorted.length === 0 ? (
          <Row
            title="No paired devices yet"
            description="Devices using the gateway's owner token don't appear here."
          />
        ) : (
          sorted.map((d) => (
            <DeviceRow
              key={d.id}
              device={d}
              isSelf={d.id === self}
              confirming={confirmRevoke === d.id}
              busy={busy === d.id}
              disabled={!connected || self === undefined || busy !== null}
              onRevoke={() => setConfirmRevoke(d.id)}
              onKeep={() => setConfirmRevoke(null)}
              onConfirm={() => void revoke(d)}
            />
          ))
        )}
      </RowCard>
    </SettingsPage>
  );
}

function DeviceRow({
  device: d,
  isSelf,
  confirming,
  busy,
  disabled,
  onRevoke,
  onKeep,
  onConfirm,
}: {
  device: PairedDevice;
  isSelf: boolean;
  confirming: boolean;
  busy: boolean;
  disabled: boolean;
  onRevoke: () => void;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  const seen = isSelf
    ? "active now"
    : d.lastSeenAt
      ? `last seen ${relativeTime(d.lastSeenAt)}`
      : null;
  return (
    <View className="gap-3 px-4 py-3">
      <View className="flex-row items-center gap-3">
        <Icon icon={deviceIcon(d.name)} />
        <View className="min-w-0 flex-1">
          <View className="flex-row items-center gap-2">
            <Text className="shrink text-[15px] leading-5" numberOfLines={1}>
              {d.name}
            </Text>
            {isSelf ? <Tag>This device</Tag> : null}
          </View>
          <Text className="mt-0.5 text-[14px] leading-[20px] text-ink-60">
            Paired {shortDate(d.createdAt)}
            {seen ? ` · ${seen}` : ""}
          </Text>
        </View>
        {confirming || isSelf ? null : (
          <Button
            size="sm"
            variant="tonal"
            onPress={onRevoke}
            disabled={disabled}
            accessibilityLabel={`Revoke ${d.name}`}
          >
            Revoke
          </Button>
        )}
      </View>
      {confirming && !isSelf ? (
        <View className="gap-2">
          <View className="flex-row gap-2">
            <Button size="sm" variant="ghost" className="px-5" disabled={busy} onPress={onKeep}>
              Keep
            </Button>
            <Button
              size="sm"
              variant="danger"
              className="flex-1"
              loading={busy}
              disabled={disabled}
              onPress={onConfirm}
            >
              Revoke access
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  );
}
