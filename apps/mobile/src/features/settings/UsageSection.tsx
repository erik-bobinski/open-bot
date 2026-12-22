import type { AgentUsage, UsageReport } from "@open-bot/contracts";
import { AVATAR_HEX } from "@open-bot/client/avatar";
import { call } from "@open-bot/client/rpc/gateway";
import { errorText } from "@open-bot/client/state/actions";
import { sortBots, useActivity } from "@open-bot/client/state/activity";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { CARD, cx, GroupLabel, Spinner, Text } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { SettingsPage } from "./parts.tsx";

/** Web's Settings → Usage: each agent's subscription limits and what each bot did. */
export function UsageSection() {
  const [report, setReport] = useState<UsageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = () =>
    call((c) => c["usage.get"]())
      .then((r) => {
        setReport(r);
        setError(null);
      })
      .catch((e: unknown) => setError(errorText(e)));
  useEffect(() => {
    void load();
  }, []);
  return (
    <SettingsPage
      title="Usage"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load().finally(() => setRefreshing(false));
      }}
    >
      {error ? <Text className="mt-2 px-1 text-[13px] text-red">{error}</Text> : null}
      {!report ? (
        error ? null : (
          <View className="items-center py-10">
            <Spinner />
          </View>
        )
      ) : (
        <>
          <GroupLabel first>Agents</GroupLabel>
          <View className="gap-3">
            {report.agents.map((agent) => (
              <AgentCard key={agent.kind} agent={agent} />
            ))}
          </View>
          <GroupLabel>Bots · last 14 days</GroupLabel>
          <BotsCard report={report} />
        </>
      )}
    </SettingsPage>
  );
}

const until = (ms: number | null) => {
  if (ms === null) return null;
  const mins = Math.max(0, Math.round((ms - Date.now()) / 60_000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
};
const compact = (n: number) =>
  n >= 1e9
    ? `${(n / 1e9).toFixed(1)}B`
    : n >= 1e6
      ? `${(n / 1e6).toFixed(1)}M`
      : n >= 1e3
        ? `${(n / 1e3).toFixed(1)}K`
        : String(n);

function AgentCard({ agent }: { agent: AgentUsage }) {
  const colors = useColors();
  const total = agent.daily.reduce((n, d) => n + d.tokens, 0);
  return (
    <View className={cx(CARD, "px-4 py-3.5")}>
      <View className="flex-row items-baseline gap-2">
        <Text className="text-[16px] font-medium">{agent.label}</Text>
        {agent.plan ? (
          <Text className="text-[13px] text-ink-60">
            {agent.plan.charAt(0).toUpperCase() + agent.plan.slice(1)} plan
          </Text>
        ) : null}
      </View>
      {agent.note && agent.windows.length === 0 ? (
        <Text className="mt-1 text-[14px] text-ink-60">{agent.note}</Text>
      ) : null}
      {agent.windows.map((w) => {
        const pct = Math.max(0, Math.min(100, w.usedPercent));
        const reset = until(w.resetsAt);
        return (
          <View key={w.label} className="mt-3">
            <View className="flex-row justify-between">
              <Text className="text-[14px]">{w.label}</Text>
              <Text className="text-[13px] text-ink-60">
                {Math.round(pct)}% used{reset ? ` · resets in ${reset}` : ""}
              </Text>
            </View>
            <View
              accessibilityRole="progressbar"
              accessibilityLabel={`${w.label}: ${Math.round(pct)}% used`}
              className="mt-1.5 h-2 overflow-hidden rounded-full bg-track"
            >
              <View
                className="h-full rounded-full"
                style={{
                  width: `${Math.max(pct, 1.5)}%`,
                  backgroundColor: pct >= 90 ? colors.red : pct >= 70 ? colors.orange : colors.blue,
                }}
              />
            </View>
          </View>
        );
      })}
      {agent.daily.length > 0 ? (
        <View className="mt-4">
          <View className="mb-1.5 flex-row justify-between">
            <Text className="text-[14px]">Tokens per day</Text>
            <Text className="text-[13px] text-ink-60">
              {compact(total)} in {agent.daily.length} active days
            </Text>
          </View>
          <Bars values={agent.daily.map((d) => d.tokens)} color={colors.blue} height={52} />
        </View>
      ) : null}
    </View>
  );
}

const lastDays = (n: number) => {
  const out: string[] = [];
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - (n - 1));
  for (let i = 0; i < n; i++) {
    out.push(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
    );
    d.setDate(d.getDate() + 1);
  }
  return out;
};

function BotsCard({ report }: { report: UsageReport }) {
  const botMap = useActivity((s) => s.bots);
  const rows = useMemo(() => {
    const days = lastDays(14);
    return sortBots(Object.values(botMap))
      .map((bot) => {
        const counts = new Map(
          report.bots.find((b) => b.botId === bot.id)?.days.map((d) => [d.date, d.turns]),
        );
        const values = days.map((d) => counts.get(d) ?? 0);
        return { bot, values, total: values.reduce((n, v) => n + v, 0) };
      })
      .sort((a, b) => b.total - a.total);
  }, [botMap, report]);
  return (
    <View className={cx(CARD, "gap-3 px-3 py-3")}>
      {rows.map(({ bot, values, total }) => (
        <View key={bot.id} className="flex-row items-center gap-3">
          <BlobAvatar avatar={bot.avatar} size={28} state="still" seed={bot.id} />
          <View className="w-24">
            <Text className="text-[14px]" numberOfLines={1}>
              {bot.name}
            </Text>
            <Text className="text-[12px] text-ink-60">
              {total === 1 ? "1 turn" : `${total} turns`}
            </Text>
          </View>
          <View className="flex-1">
            <Bars values={values} color={AVATAR_HEX[bot.avatar.color] ?? "#888"} height={30} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** One-series daily columns, rounded tops on the baseline. */
function Bars({ values, color, height }: { values: number[]; color: string; height: number }) {
  const colors = useColors();
  const max = Math.max(1, ...values);
  return (
    <View className="flex-row items-end gap-[2px]" style={{ height }}>
      {values.map((v, i) => (
        <View
          key={i}
          className="flex-1 rounded-t-[3px]"
          style={{
            height: v ? Math.max(3, (v / max) * height) : 2,
            backgroundColor: v ? color : colors.ink10,
          }}
        />
      ))}
    </View>
  );
}
