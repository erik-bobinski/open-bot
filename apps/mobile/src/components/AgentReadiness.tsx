import { AGENT_FIX, type AgentFix } from "@open-bot/client/labels";
import { loadProviders, providerUsable, useProviders } from "@open-bot/client/state/providers";
import { useEffect } from "react";
import { View } from "react-native";

import { cx, Text } from "./ui.tsx";

/** Which agents the gateway can use, and what to run for the ones it can't. */
export function AgentReadiness() {
  const list = useProviders((s) => s.list);
  useEffect(() => {
    void loadProviders();
  }, []);
  if (!list) return null;
  const none = !list.some(providerUsable);
  return (
    <View className="w-full rounded-2xl bg-card p-2">
      <Text className={cx("px-2.5 pt-1.5 pb-1 text-[14px]", none ? "text-ink" : "text-ink-60")}>
        {none ? "No agent on your gateway is ready yet" : "Agents on your gateway"}
      </Text>
      {list.map((p) => {
        const ready = providerUsable(p);
        const fix = AGENT_FIX[p.kind];
        return (
          <View key={p.kind} className="flex-row items-start gap-2.5 rounded-lg px-2.5 py-2">
            <View className={cx("mt-1.5 size-2 rounded-full", ready ? "bg-green" : "bg-orange")} />
            <View className="min-w-0 flex-1">
              <Text className="text-[15px]">
                {p.label}
                <Text className="text-ink-60">{ready ? ` · ${p.detail}` : ""}</Text>
              </Text>
              {!ready && fix ? <FixLine fix={p.installed ? fix.login : fix.install} /> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function FixLine({ fix }: { fix: AgentFix }) {
  return (
    <Text className="mt-0.5 text-[14px] leading-[20px] text-ink-60">
      {fix.lead}
      {fix.cmd ? (
        <>
          {" "}
          <Text selectable className="font-mono text-[13.5px] text-ink">
            {fix.cmd}
          </Text>
        </>
      ) : null}
      {fix.tail ? ` ${fix.tail}` : null}
    </Text>
  );
}
