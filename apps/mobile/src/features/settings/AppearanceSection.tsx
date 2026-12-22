import { Pressable, View } from "react-native";

import { cx, RowCard, Text } from "../../components/ui.tsx";
import { setThemePreference, useThemePreference, type ThemePreference } from "../../theme.ts";
import { SettingsPage } from "./parts.tsx";

export const THEMES: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function AppearanceSection() {
  const theme = useThemePreference((s) => s.preference);
  return (
    <SettingsPage title="Appearance">
      <RowCard className="mt-4">
        <View className="gap-3 px-4 py-3.5">
          <View>
            <Text className="text-[15px] leading-5">Theme</Text>
            <Text className="mt-0.5 text-[14px] leading-[20px] text-ink-60">
              System follows your phone. Saved on this phone only.
            </Text>
          </View>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="Theme"
            className="flex-row rounded-xl border-[0.5px] border-ink-10 bg-panel p-0.5"
          >
            {THEMES.map((t) => {
              const on = theme === t.value;
              return (
                <Pressable
                  key={t.value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={t.label}
                  onPress={() => setThemePreference(t.value)}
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
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </RowCard>
    </SettingsPage>
  );
}
