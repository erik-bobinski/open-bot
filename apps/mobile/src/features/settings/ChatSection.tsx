import {
  loadGatewaySettings,
  MID_TURN_INFO,
  updateGatewaySettings,
  useGatewaySettings,
} from "@open-bot/client/state/gatewaySettings";
import { useEffect } from "react";
import { Pressable, View } from "react-native";

import { cx, RowCard, Text } from "../../components/ui.tsx";
import { SettingsPage } from "./parts.tsx";

const MODES = ["steer", "queue"] as const;

/** Web's Chat settings: what happens when you message a bot mid-turn (gateway-wide). */
export function ChatSection() {
  const settings = useGatewaySettings((s) => s.settings);
  const error = useGatewaySettings((s) => s.error);
  useEffect(() => {
    void loadGatewaySettings();
  }, []);
  const mode = settings?.midTurn ?? "steer";
  return (
    <SettingsPage title="Chat">
      <RowCard className="mt-4">
        <View className="gap-3 px-4 py-3.5">
          <View>
            <Text className="text-[15px] leading-5">When you message a bot mid-turn</Text>
            <Text className="mt-0.5 text-[14px] leading-[20px] text-ink-60">
              {MID_TURN_INFO[mode].detail}
            </Text>
          </View>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="When you message a bot mid-turn"
            className="flex-row rounded-xl border-[0.5px] border-ink-10 bg-panel p-0.5"
          >
            {MODES.map((m) => {
              const on = mode === m;
              return (
                <Pressable
                  key={m}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on, disabled: !settings }}
                  accessibilityLabel={MID_TURN_INFO[m].label}
                  disabled={!settings}
                  onPress={() => void updateGatewaySettings({ midTurn: m })}
                  className={cx(
                    "h-9 flex-1 items-center justify-center rounded-[10px]",
                    on ? "bg-primary" : "active:bg-pressed",
                  )}
                >
                  <Text
                    className={cx(
                      "text-[15px]",
                      on ? "font-medium text-primary-fg" : "text-ink-60",
                    )}
                  >
                    {MID_TURN_INFO[m].label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {error ? <Text className="text-[14px] text-red">{error}</Text> : null}
        </View>
      </RowCard>
    </SettingsPage>
  );
}
