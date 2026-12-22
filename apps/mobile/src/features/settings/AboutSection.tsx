import { PROTOCOL_VERSION } from "@open-bot/contracts";
import { useConnection } from "@open-bot/client/state/connection";
import Constants, { ExecutionEnvironment } from "expo-constants";

import { runningUpdate } from "../../appUpdates.ts";
import { Row, RowCard, Text } from "../../components/ui.tsx";
import { SettingsPage } from "./parts.tsx";

/** The app's version: the native build's on a device, else app.json's (Expo Go / web). */
export const appVersion = (): string =>
  Constants.nativeAppVersion && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient
    ? Constants.nativeAppVersion
    : (Constants.expoConfig?.version ?? "dev");

export function AboutSection() {
  const info = useConnection((s) => s.serverInfo);
  return (
    <SettingsPage title="About">
      <RowCard className="mt-4">
        <Row title="Open Bot" description="A self-hosted bot messenger for your coding CLIs." />
        <Row title="App version" description={runningUpdate() ?? undefined}>
          <Text className="text-[15px] text-ink-60">{appVersion()}</Text>
        </Row>
        <Row
          title="Gateway"
          description={info ? `${info.name} ${info.version} on ${info.hostname}` : "Not connected"}
        />
        <Row title="Protocol">
          <Text className="text-[15px] text-ink-60">v{PROTOCOL_VERSION}</Text>
        </Row>
      </RowCard>
    </SettingsPage>
  );
}
