import { Check, ChevronDown, type LucideIcon } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { cx, Icon, Sheet, Text } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";

/**
 * The computer view's dark chrome (web's BarButton / DarkSelect / terminal tabs). It stays dark in
 * both themes, like the remote screen it frames; pickers open the app's normal sheet.
 */
const WHITE_80 = "rgba(255,255,255,0.8)";
const WHITE_50 = "rgba(255,255,255,0.5)";

export function BarButton({
  label,
  icon,
  onPress,
  primary,
  pressed,
  disabled,
  children,
  className,
}: {
  label: string;
  icon?: LucideIcon;
  onPress: () => void;
  primary?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected: pressed }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      className={cx(
        "h-9 shrink-0 flex-row items-center justify-center gap-1.5 rounded-xl",
        children ? "px-3" : "w-9",
        primary
          ? "bg-white active:bg-white/85"
          : pressed
            ? "bg-white/15 active:bg-white/20"
            : "active:bg-white/10",
        disabled && "opacity-40",
        className,
      )}
    >
      {icon ? (
        <Icon icon={icon} size={children ? 16 : 19} color={primary ? "#141414" : WHITE_80} />
      ) : null}
      {children ? (
        <Text
          className={cx("text-[15px] font-medium", primary ? "text-[#141414]" : "text-white/85")}
          numberOfLines={1}
        >
          {children}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** Screen ⇄ Terminal. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string; icon: LucideIcon; disabled?: boolean }>;
  onChange: (value: T) => void;
}) {
  return (
    <View accessibilityRole="tablist" className="h-9 flex-row rounded-xl bg-white/10 p-0.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityLabel={o.label}
            accessibilityState={{ selected: on, disabled: !!o.disabled }}
            disabled={o.disabled}
            onPress={() => onChange(o.value)}
            className={cx(
              "flex-row items-center gap-1.5 rounded-[10px] px-2.5",
              on ? "bg-white/20" : "active:bg-white/10",
              o.disabled && "opacity-40",
            )}
          >
            <Icon icon={o.icon} size={15} color={on ? "#ffffff" : WHITE_50} />
            <Text className={cx("text-[14px] font-medium", on ? "text-white" : "text-white/60")}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Web's DarkSelect: a translucent chip that opens a picker sheet. */
export function DarkSelect<T extends string>({
  value,
  options,
  onChange,
  title,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string; detail?: string }>;
  onChange: (value: T) => void;
  title: string;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={() => setOpen(true)}
        className="h-8 shrink-0 flex-row items-center gap-1 rounded-lg bg-white/10 pr-2 pl-2.5 active:bg-white/15"
      >
        <Text className="text-[14px] text-white/85" numberOfLines={1}>
          {current?.label ?? value}
        </Text>
        <ChevronDown size={14} color={WHITE_50} strokeWidth={1.8} />
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title={title} scroll={false}>
        <ScrollView className="max-h-[420px]" contentContainerClassName="px-3 pb-1">
          {options.map((o) => (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ selected: o.value === value }}
              onPress={() => {
                setOpen(false);
                onChange(o.value);
              }}
              className="min-h-12 flex-row items-center gap-3 rounded-xl px-3 py-2.5 active:bg-pressed"
            >
              <View className="flex-1">
                <Text className="text-[16px]">{o.label}</Text>
                {o.detail ? (
                  <Text className="mt-0.5 text-[14px] leading-[20px] text-ink-60">{o.detail}</Text>
                ) : null}
              </View>
              {o.value === value ? <Icon icon={Check} size={18} color={colors.ink} /> : null}
            </Pressable>
          ))}
        </ScrollView>
      </Sheet>
    </>
  );
}

/** One key on the accessory row above the keyboard. */
export function KeyCap({
  label,
  text,
  icon,
  onPress,
  active,
  wide,
}: {
  label: string;
  text?: string;
  icon?: LucideIcon;
  onPress: () => void;
  /** A latched modifier. */
  active?: boolean;
  wide?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={cx(
        "h-9 items-center justify-center rounded-lg",
        wide ? "px-3" : "min-w-10 px-2",
        active ? "bg-white active:bg-white/85" : "bg-white/10 active:bg-white/20",
      )}
    >
      {icon ? (
        <Icon icon={icon} size={17} color={active ? "#141414" : WHITE_80} />
      ) : (
        <Text
          className={cx("text-[15px] font-medium", active ? "text-[#141414]" : "text-white/85")}
        >
          {text ?? label}
        </Text>
      )}
    </Pressable>
  );
}

/** Horizontally scrolling row of KeyCaps, pinned above the keyboard. */
export function KeyRow({ children }: { children: ReactNode }) {
  return (
    <View className="bg-computer-bar">
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="items-center gap-1.5 px-2 py-1.5"
      >
        {children}
      </ScrollView>
    </View>
  );
}
