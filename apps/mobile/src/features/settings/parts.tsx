import type { AgentFix } from "@open-bot/client/labels";
import { useNavigation } from "@react-navigation/native";
import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { Platform, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BAR_TEXT_GROWS, cx, Icon, Text } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";

/**
 * Building blocks of the Settings sheet: an iOS nav bar (‹ Settings · title · Done), the page
 * scroller, navigation rows with a value and chevron, and the small inline bits web renders as
 * <code> / <kbd>.
 */

// An iOS `modal` (page sheet) already sits below the status bar; elsewhere honour the inset.
const useTopInset = () => {
  const insets = useSafeAreaInsets();
  return Platform.OS === "ios" ? 0 : insets.top;
};

export function SettingsHeader({ title, back }: { title: string; back?: boolean }) {
  const navigation = useNavigation();
  const top = useTopInset();
  return (
    <View className="bg-panel" style={{ paddingTop: top }}>
      <View className="h-14 flex-row items-center justify-between px-1.5">
        <View className="absolute inset-x-0 items-center" style={{ pointerEvents: "none" }}>
          <Text
            accessibilityRole="header"
            className="text-[17px] font-medium"
            numberOfLines={1}
            maxFontSizeMultiplier={BAR_TEXT_GROWS}
          >
            {title}
          </Text>
        </View>
        {back ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Settings"
            hitSlop={6}
            onPress={() => navigation.goBack()}
            className="h-10 flex-row items-center rounded-xl pr-2.5 active:bg-pressed"
          >
            <Icon icon={ChevronLeft} size={26} strokeWidth={1.8} />
            <Text className="-ml-0.5 text-[17px]" maxFontSizeMultiplier={BAR_TEXT_GROWS}>
              Settings
            </Text>
          </Pressable>
        ) : (
          <View />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Done"
          hitSlop={6}
          onPress={() => navigation.getParent()?.goBack()}
          className="h-10 justify-center rounded-xl px-2.5 active:bg-pressed"
        >
          <Text className="text-[17px] font-semibold" maxFontSizeMultiplier={BAR_TEXT_GROWS}>
            Done
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/** One section's page: nav bar + scroller (pull to refresh where it means something). */
export function SettingsPage({
  title,
  back = true,
  onRefresh,
  refreshing = false,
  children,
}: {
  title: string;
  back?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const colors = useColors();
  return (
    <View className="flex-1 bg-panel">
      <SettingsHeader title={title} back={back} />
      <ScrollView
        // Some pages have forms: they scroll clear of the keyboard, and a drag puts it away.
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="w-full max-w-[640px] self-center px-4 pt-2"
        contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.ink40}
            />
          ) : undefined
        }
      >
        {children}
      </ScrollView>
    </View>
  );
}

/** A row that pushes a section: icon, label, current value, chevron. */
export function NavRow({
  icon,
  label,
  value,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  value?: ReactNode;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="min-h-14 flex-row items-center gap-3 py-3 pr-3 pl-3.5 active:bg-pressed"
    >
      <Icon icon={icon} />
      <Text className="flex-1 text-[16px]" numberOfLines={1}>
        {label}
      </Text>
      {typeof value === "string" ? (
        <Text className="max-w-[55%] text-[15px] text-ink-40" numberOfLines={1}>
          {value}
        </Text>
      ) : (
        value
      )}
      <Icon icon={ChevronRight} size={18} color={colors.ink30} />
    </Pressable>
  );
}

/** Green / orange status dot (web's `size-1.5 rounded-full`). */
export const Dot = ({ ok }: { ok: boolean }) => (
  <View className={cx("size-2 rounded-full", ok ? "bg-green" : "bg-orange")} />
);

/** Section intro / footnote text, set like iOS group footers (red for errors). */
export function Note({
  children,
  className,
  error,
}: {
  children: ReactNode;
  className?: string;
  error?: boolean;
}) {
  const colors = useColors();
  return (
    <Text
      className={cx("px-1 text-[14px] leading-[20px] text-ink-60", className)}
      style={error ? { color: colors.red } : undefined}
    >
      {children}
    </Text>
  );
}

export type Tone = "green" | "orange" | "muted" | "faint";

/** Status text in a status colour (a style, so it wins over Text's default ink class). */
export function ToneText({
  tone,
  className,
  children,
}: {
  tone: Tone;
  className?: string;
  children: ReactNode;
}) {
  const colors = useColors();
  const color = {
    green: colors.green,
    orange: colors.orange,
    muted: colors.ink60,
    faint: colors.ink40,
  }[tone];
  return (
    <Text className={cx("text-[15px]", className)} style={{ color }}>
      {children}
    </Text>
  );
}

/** Web's providerDetail: `backticked` spans as code. */
export function Detail({ text }: { text: string }) {
  return text.split("`").map((piece, i) =>
    i % 2 ? (
      <Text key={i} selectable className="font-mono text-[13.5px] text-ink">
        {piece}
      </Text>
    ) : (
      piece
    ),
  );
}

/** What to run on the gateway for an agent that isn't ready (AGENT_FIX). */
export function FixLine({ fix }: { fix: AgentFix }) {
  return (
    <Text className="mt-1 text-[14px] leading-[20px] text-ink-60">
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

/** Small soft-filled tag ("This device"). */
export const Tag = ({ children }: { children: string }) => (
  <View className="rounded-md bg-ink-10 px-1.5 py-px">
    <Text className="text-[13px] font-medium text-ink-60">{children}</Text>
  </View>
);
