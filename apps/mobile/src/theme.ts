import type { Avatar } from "@open-bot/contracts";
import { NAME_COLORS } from "@open-bot/client/avatar";
import { isString, readJson, writeJson } from "@open-bot/client/lib/storage";
import { Uniwind, useUniwind } from "uniwind";
import { create } from "zustand";

import { darkColors, lightColors } from "./themeTokens.ts";

export type Colors = Record<keyof typeof lightColors, string>;
export type ThemePreference = "system" | "light" | "dark";

const KEY = "open-bot.theme";
const isPreference = (v: unknown): v is ThemePreference =>
  isString(v) && (v === "system" || v === "light" || v === "dark");

/** Same setting as web's Appearance: System / Light / Dark, remembered on this device. */
export const useThemePreference = create<{ readonly preference: ThemePreference }>(() => ({
  preference: readJson(KEY, "system", isPreference),
}));

export function applyThemePreference(): void {
  Uniwind.setTheme(useThemePreference.getState().preference);
}

export function setThemePreference(preference: ThemePreference): void {
  writeJson(KEY, preference);
  useThemePreference.setState({ preference });
  Uniwind.setTheme(preference);
}

export const useIsDark = (): boolean => useUniwind().theme === "dark";

/** Raw colours for places classes can't reach (icons, SVG, native props). */
export const useColors = (): Colors => (useIsDark() ? darkColors : lightColors);

/** A bot's name in its own color (web's nameColor); white and gray bots get plain secondary text. */
export function useNameColor(): (avatar: Avatar | undefined) => string {
  const dark = useIsDark();
  const colors = useColors();
  return (avatar) => {
    const ink = avatar ? NAME_COLORS[avatar.color] : null;
    return ink ? (dark ? ink.dark : ink.light) : colors.ink60;
  };
}

const channels = (color: string): number[] =>
  color.startsWith("#")
    ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
    : (color.match(/[\d.]+/g) ?? []).map(Number);

/**
 * A see-through colour on a solid one, as the solid colour you end up seeing: for what has to
 * match the fill behind it (the gaps in a group's avatar on a pressed row).
 */
export function blend(top: string, base: string): string {
  const [r = 0, g = 0, b = 0, a = 1] = channels(top);
  const under = channels(base);
  const mixed = [r, g, b].map((c, i) => Math.round(c * a + (under[i] ?? 0) * (1 - a)));
  return `rgb(${mixed.join(", ")})`;
}
