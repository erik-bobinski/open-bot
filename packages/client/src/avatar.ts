import type { AvatarColor, AvatarShape, ThreadStatus } from "@open-bot/contracts";
import { CREATURES, MARKS, MORE_CREATURES, OBJECTS } from "@open-bot/contracts";

export { AVATAR_SHAPES } from "@open-bot/contracts";

/**
 * Avatar data shared by web and mobile: the picker groups, the palette, and how a thread's
 * status maps to the figure's pose (see avatarArt.tsx for the shapes).
 */
export type BlobState = "idle" | "thinking" | "working" | "waiting" | "error" | "still";

export const AVATAR_GROUPS: ReadonlyArray<{ label: string; shapes: ReadonlyArray<AvatarShape> }> = [
  { label: "Creatures", shapes: [...CREATURES, ...MORE_CREATURES] },
  { label: "Objects", shapes: OBJECTS },
  { label: "Marks", shapes: MARKS },
];

/** Bot colors, in the picker's order. */
export const AVATAR_COLORS: ReadonlyArray<AvatarColor> = [
  "white",
  "sand",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
  "gray",
];

/** Avatar colours (same in light and dark). Web reads them as `--av-*` CSS variables. */
export const AVATAR_HEX: Record<AvatarColor, string> = {
  white: "#ececec",
  sand: "#d9c2a0",
  red: "#ef5b5b",
  orange: "#f28c3a",
  yellow: "#f4c53e",
  green: "#3db57f",
  teal: "#2db9b0",
  blue: "#4f8eff",
  purple: "#9d72ff",
  pink: "#f47db8",
  gray: "#8f8f8f",
};
export const AVATAR_INK = "#141414";

/** Maps thread status to an avatar pose. */
export const blobStateFor = (status: ThreadStatus | undefined, thinking = false): BlobState =>
  status === "running"
    ? thinking
      ? "thinking"
      : "working"
    : status === "waiting"
      ? "waiting"
      : status === "error"
        ? "error"
        : "idle";

/** Spreads blinks so a roster doesn't blink in unison: an offset into the 6.5 s cycle. */
export const blinkOffsetMs = (seed: string): number => {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return Math.abs(h) % 6500;
};

/**
 * A bot's color as text: its name over its messages and in @mentions in a group chat,
 * readable on either theme. Null: plain secondary text (white and gray).
 */
export const NAME_COLORS: Readonly<
  Record<AvatarColor, { readonly light: string; readonly dark: string } | null>
> = {
  white: null,
  gray: null,
  orange: { light: "#a45312", dark: "#ea8d42" },
  purple: { light: "#7744ea", dark: "#a380f1" },
  blue: { light: "#1962e3", dark: "#6193ed" },
  green: { light: "#287854", dark: "#3db57f" },
  red: { light: "#d21717", dark: "#ed5d5d" },
  pink: { light: "#cc1770", dark: "#f180b8" },
  yellow: { light: "#81630e", dark: "#ebc047" },
  teal: { light: "#1d7772", dark: "#2db9b0" },
  sand: { light: "#836334", dark: "#d9c2a0" },
};
