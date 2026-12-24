import { PROTOCOL_VERSION } from "@open-bot/contracts";
import { disconnect, retryNow } from "@open-bot/client/rpc/gateway";
import { normalizeUrl } from "@open-bot/client/rpc/settings";
import { useConnection, type ConnectionStatus } from "@open-bot/client/state/connection";
import * as Clipboard from "expo-clipboard";
import { Check, Copy } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { Button, GroupLabel, ConfirmSheet, Row, RowCard, Text } from "../../components/ui.tsx";
import { useRetryCountdown } from "../connect/ConnectionStatus.tsx";
import { Dot, Note, SettingsPage, ToneText } from "./parts.tsx";
import { signOut } from "./session.ts";

export const statusText = (status: ConnectionStatus): string =>
  status === "connected"
    ? "Connected"
    : status === "reconnecting"
      ? "Reconnecting…"
      : status === "connecting"
        ? "Connecting…"
        : "Offline";

export function ConnectionSection() {
  const status = useConnection((s) => s.status);
  const settings = useConnection((s) => s.settings);
  const info = useConnection((s) => s.serverInfo);
  const error = useConnection((s) => s.error);
  const nextRetryAt = useConnection((s) => s.nextRetryAt);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const signOutConfirmed = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const url = settings ? normalizeUrl(settings.url) : null;
  const connected = status === "connected";

  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timeout);
  }, [copied]);

  const copy = async () => {
    if (!url) return;
    setCopyError(false);
    try {
      const ok = await Clipboard.setStringAsync(url);
      setCopied(ok);
      setCopyError(!ok);
    } catch {
      setCopyError(true);
    }
  };

  const confirm = async () => {
    setSigningOut(true);
    setSignOutError(false);
    try {
      await signOut();
    } catch {
      setSignOutError(true);
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <SettingsPage title="Connection">
      <View className="h-2" />
      <GroupLabel first>Gateway</GroupLabel>
      <RowCard>
        {/* The URL gets the card's full width under the title: beside the Copy button it had
            no room, and with no spaces to break at it wrapped mid-port. */}
        <View className="gap-1 px-4 py-3">
          <View className="min-h-7 flex-row items-center gap-3">
            <Text className="flex-1 text-[15px] leading-5">Gateway URL</Text>
            {url ? (
              <Button
                size="sm"
                variant="ghost"
                icon={copied ? Check : Copy}
                accessibilityLabel="Copy gateway URL"
                onPress={() => void copy()}
              >
                {copied ? "Copied" : "Copy"}
              </Button>
            ) : null}
          </View>
          <Text selectable className="font-mono text-[14px] leading-[20px] text-ink-60">
            {url ?? "Not set"}
          </Text>
        </View>
        {copyError ? (
          <Note error className="px-4 pb-2">
            Couldn’t copy the gateway URL.
          </Note>
        ) : null}
        <View className="gap-2.5 px-4 py-3">
          <View className="min-h-7 flex-row items-center gap-3">
            <Text className="flex-1 text-[15px] leading-5">Status</Text>
            <View className="flex-row items-center gap-1.5">
              <Dot ok={connected} />
              <ToneText tone={connected ? "green" : "muted"}>{statusText(status)}</ToneText>
            </View>
          </View>
          {connected ? null : (
            <>
              {error ? (
                <Text className="text-[14px] leading-[20px] text-ink-60">{error}</Text>
              ) : null}
              <View className="flex-row items-center gap-3">
                <RetryCountdown key={nextRetryAt} />
                <Button size="sm" variant="tonal" onPress={retryNow}>
                  Retry now
                </Button>
              </View>
            </>
          )}
        </View>
        {info ? (
          <Row title="Host" description={`The machine the gateway runs on (${info.platform}).`}>
            <Text className="max-w-[150px] text-[15px]" numberOfLines={1}>
              {info.hostname}
            </Text>
          </Row>
        ) : null}
        {info ? (
          <Row title="Gateway version">
            <Text className="text-[15px] text-ink-60">
              {info.name} {info.version}
            </Text>
          </Row>
        ) : null}
        <Row title="Protocol">
          <Text className="text-[15px] text-ink-60">v{PROTOCOL_VERSION}</Text>
        </Row>
      </RowCard>

      <GroupLabel>This phone</GroupLabel>
      <RowCard>
        <Row
          title="Change gateway"
          description="Edit the gateway URL or access token on the Connect screen."
        >
          <Button size="sm" variant="tonal" onPress={disconnect}>
            Change
          </Button>
        </Row>
        <Row
          title="Sign out"
          description="Forgets the saved token on this phone. You'll need to pair again to reconnect."
        >
          <Button
            size="sm"
            variant="danger"
            loading={signingOut}
            onPress={() => setConfirmSignOut(true)}
          >
            Sign out
          </Button>
        </Row>
      </RowCard>
      {signOutError ? (
        <Note error className="mt-2">
          Couldn’t remove the saved token. Try signing out again.
        </Note>
      ) : null}

      <ConfirmSheet
        visible={confirmSignOut}
        title="Sign out of this gateway?"
        confirmLabel="Sign out"
        onCancel={() => setConfirmSignOut(false)}
        onConfirm={() => {
          signOutConfirmed.current = true;
          setConfirmSignOut(false);
        }}
        // The whole app goes with it: let the sheet close first.
        onDismissed={() => {
          if (!signOutConfirmed.current) return;
          signOutConfirmed.current = false;
          void confirm();
        }}
      >
        {`This phone will forget the access token for ${info?.hostname ?? url ?? "this gateway"}.`}
      </ConfirmSheet>
    </SettingsPage>
  );
}

function RetryCountdown() {
  const countdown = useRetryCountdown();
  return (
    <Text className="flex-1 text-[14px] text-ink-40">
      {countdown !== null ? `Trying again in ${countdown}s` : "Trying again…"}
    </Text>
  );
}
