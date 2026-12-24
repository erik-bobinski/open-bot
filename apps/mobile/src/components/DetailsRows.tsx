import { ChevronRight, type LucideIcon } from "lucide-react-native";
import { Children, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useColors } from "../theme.ts";
import { Icon, Text, Toggle } from "./ui.tsx";

/** A row's value: "None", "1 file", "12 files", or nothing while it isn't known. */
export const howMany = (n: number | undefined, one: string, more: string): string | undefined =>
  n === undefined ? undefined : n === 0 ? "None" : `${n} ${n === 1 ? one : more}`;

/** Rows of a details page that belong together, in one card. */
export function RowGroup({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <View>
      <View className="overflow-hidden rounded-2xl bg-card">
        {Children.toArray(children).map((row, i) => (
          <View key={i}>
            {i > 0 ? <View className="ml-[50px] h-px bg-line" /> : null}
            {row}
          </View>
        ))}
      </View>
      {hint ? (
        <Text className="mt-2 px-4 text-[13px] leading-[18px] text-ink-40">{hint}</Text>
      ) : null}
    </View>
  );
}

/** Opens a page. `value`: how things are there now; undefined while that isn't known. */
export function PageRow({
  icon,
  label,
  value,
  onPress,
  danger = false,
}: {
  icon: LucideIcon;
  label: string;
  value?: string | undefined;
  onPress: () => void;
  /** Does something that can't be undone, instead of opening a page. */
  danger?: boolean;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      onPress={onPress}
      className="min-h-[52px] flex-row items-center gap-3 py-1.5 pr-3 pl-4 active:bg-pressed"
    >
      <Icon icon={icon} size={20} color={danger ? colors.red : colors.ink60} />
      <Text className={danger ? "flex-1 text-[16px] text-red" : "flex-1 text-[16px]"}>{label}</Text>
      {value ? (
        <Text className="max-w-[45%] text-[16px] text-ink-60" numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {danger ? null : <Icon icon={ChevronRight} size={18} color={colors.ink30} />}
    </Pressable>
  );
}

export function SwitchRow({
  icon,
  label,
  checked,
  onChange,
}: {
  icon: LucideIcon;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <View className="min-h-[52px] flex-row items-center gap-3 py-1.5 pr-4 pl-4">
      <Icon icon={icon} size={20} />
      <Text className="flex-1 text-[16px]">{label}</Text>
      {/* On its own it sits at the top of the row. */}
      <View>
        <Toggle label={label} checked={checked} onChange={onChange} />
      </View>
    </View>
  );
}

/** Who it's about, at the top: its picture, its name, what it is, and Edit. */
export function DetailsHead({
  picture,
  name,
  about,
  onEdit,
}: {
  picture: ReactNode;
  name: string;
  about: string;
  onEdit: () => void;
}) {
  return (
    <View className="items-center">
      {picture}
      <Text
        accessibilityRole="header"
        className="mt-3 text-center text-[22px] leading-7 font-medium"
        numberOfLines={2}
      >
        {name}
      </Text>
      <Text className="mt-0.5 text-center text-[14px] leading-[20px] text-ink-60" numberOfLines={2}>
        {about}
      </Text>
      <Pressable
        accessibilityRole="button"
        hitSlop={6}
        onPress={onEdit}
        className="mt-3 h-9 justify-center rounded-full bg-field px-4.5 active:bg-pressed"
      >
        <Text className="text-[15px] font-medium">Edit</Text>
      </Pressable>
    </View>
  );
}
