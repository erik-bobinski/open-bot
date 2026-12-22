import type { ProviderStatus } from "@open-bot/contracts";
import { detailBesideStatus } from "@open-bot/client/botForm";
import { AGENT_FIX } from "@open-bot/client/labels";
import { loadProviders, useProviders } from "@open-bot/client/state/providers";
import { RefreshCw } from "lucide-react-native";
import { useEffect } from "react";
import { View } from "react-native";

import { Button, RowCard, Text } from "../../components/ui.tsx";
import { Detail, FixLine, Note, SettingsPage, ToneText, type Tone } from "./parts.tsx";

export const agentState = (p: ProviderStatus): { text: string; tone: Tone } =>
  !p.installed
    ? { text: "Not installed", tone: "faint" }
    : p.authenticated === false
      ? { text: "Not signed in", tone: "orange" }
      : p.authenticated === null
        ? { text: "Installed", tone: "muted" }
        : { text: "Ready", tone: "green" };

/** Web's Providers section: the coding CLIs on the gateway host, plus how to fix the rest. */
export function AgentsSection() {
  const list = useProviders((s) => s.list);
  const loading = useProviders((s) => s.loading);
  const error = useProviders((s) => s.error);
  useEffect(() => {
    void loadProviders(true);
  }, []);
  return (
    <SettingsPage
      title="Agents"
      refreshing={loading && list !== null}
      onRefresh={() => void loadProviders(true)}
    >
      <View className="mt-2 mb-3 flex-row items-center gap-3">
        <Note className="flex-1">
          The coding CLIs installed on the gateway host, using its own logins.
        </Note>
        <Button
          size="sm"
          variant="ghost"
          icon={RefreshCw}
          loading={loading}
          onPress={() => void loadProviders(true)}
        >
          Check again
        </Button>
      </View>
      {error ? (
        <Note error className="mb-3">
          {error}
        </Note>
      ) : null}
      {!list ? (
        <View accessibilityLabel="Loading agents" accessibilityRole="progressbar" className="gap-2">
          {[0, 1, 2].map((i) => (
            <View key={i} className="h-16 rounded-2xl bg-card" />
          ))}
        </View>
      ) : (
        <RowCard>
          {list.map((p) => {
            const state = agentState(p);
            const detail = detailBesideStatus(p);
            const hints = AGENT_FIX[p.kind];
            const fix = !p.installed
              ? hints?.install
              : p.authenticated === false
                ? hints?.login
                : undefined;
            const showFix = fix && (!fix.cmd || !detail.includes("`" + fix.cmd + "`"));
            return (
              <View key={p.kind} className="px-4 py-3">
                <View className="flex-row items-start gap-3">
                  <Text className="min-w-0 flex-1 text-[15px] leading-5">
                    {p.label}
                    {p.version ? (
                      <Text className="text-[13px] text-ink-40">{`  ${p.version}`}</Text>
                    ) : null}
                  </Text>
                  <ToneText tone={state.tone} className="leading-5">
                    {state.text}
                  </ToneText>
                </View>
                {detail || p.models.length > 0 ? (
                  <Text className="mt-0.5 text-[13px] leading-[18px] text-ink-60">
                    <Detail text={detail} />
                    {p.models.length > 0 ? (
                      <Text className="text-[13px] text-ink-40">
                        {detail ? " · " : ""}
                        {p.models.length} {p.models.length === 1 ? "model" : "models"}
                      </Text>
                    ) : null}
                  </Text>
                ) : null}
                {showFix ? <FixLine fix={fix} /> : null}
              </View>
            );
          })}
        </RowCard>
      )}
    </SettingsPage>
  );
}
