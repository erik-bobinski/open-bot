import { PROTOCOL_VERSION } from "@open-bot/contracts";
import { useConnection } from "@open-bot/client/state/connection";
import { canPick, TRACKS, trackText, useUpdates } from "@open-bot/client/state/updates";
import Constants, { ExecutionEnvironment } from "expo-constants";

import { runningUpdate } from "../../appUpdates.ts";
import { Row, RowCard, Select, Text } from "../../components/ui.tsx";
import { SettingsPage } from "./parts.tsx";

/** What was installed on this phone. Updates come on top of it, without installing anything. */
const installed = (): string =>
  Constants.nativeAppVersion && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient
    ? Constants.nativeAppVersion
    : (Constants.expoConfig?.version ?? "dev");

/** Open Bot's version, the same number as the gateway's and the other apps'. */
export const appVersion = (): string => {
  const release: unknown = Constants.expoConfig?.extra?.release;
  return typeof release === "string" ? release : installed();
};

export function AboutSection() {
  const info = useConnection((s) => s.serverInfo);
  const { updates, error, pick } = useUpdates();
  const problem = error ?? updates?.problem;
  return (
    <SettingsPage title="About">
      <RowCard className="mt-4">
        <Row title="Open Bot" description="A self-hosted bot messenger for your coding CLIs." />
        <Row
          title="App version"
          description={[runningUpdate(), `Installed app ${installed()}`]
            .filter(Boolean)
            .join(" · ")}
        >
          <Text className="text-[15px] text-ink-60">{appVersion()}</Text>
        </Row>
        {updates ? (
          <Row title="Update track" description={trackText(updates)}>
            <Select
              chip
              className="w-[112px]"
              title="Update track"
              value={updates.track}
              onChange={(track) => void pick(track)}
              disabled={!canPick(updates)}
              options={TRACKS}
            />
          </Row>
        ) : null}
        {problem ? <Row title="The last move didn’t work" description={problem} /> : null}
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
