import { namedParts, type Mentionable } from "@open-bot/contracts";

/**
 * How wide a table's columns are, from what's in them: rows are laid out one by one, so nothing
 * measures a column. Letter widths are the system font's in semibold, as a share of its size and
 * rounded up: a column too narrow breaks a word in two ("Coun/t"), a bit too wide shows nowhere.
 */
const letter = (c: string): number =>
  /[ijlI|!'.,:;/\\ ]/.test(c)
    ? 0.33
    : /[ftr()[\]{}\-"*`]/.test(c)
      ? 0.53
      : /[mMwW@%&—…]/.test(c)
        ? 0.98
        : /[A-Z]/.test(c)
          ? 0.78
          : /\p{Extended_Pictographic}/u.test(c)
            ? 1.45
            : c > "\u2e7f"
              ? 1.05
              : 0.67;

/** Code is set a bit smaller, in letters that are all as wide. */
const CODE_LETTER = 0.61;
/** A named bot's picture (Mention.tsx). */
export const PICTURE = 21;

interface Node {
  readonly type: string;
  readonly value?: unknown;
  readonly children?: ReadonlyArray<unknown>;
}

function textWidth(node: Node, size: number, bots: ReadonlyArray<Mentionable> | undefined): number {
  if (node.type === "inlineCode") return [...String(node.value)].length * CODE_LETTER * size;
  if (typeof node.value === "string") {
    const letters = [...node.value].reduce((sum, c) => sum + letter(c) * size, 0);
    const named = bots
      ? namedParts(node.value, bots, true).filter((p) => p.type === "mention" && p.id).length
      : 0;
    return letters + (named * PICTURE * size) / FONT;
  }
  return (node.children ?? []).reduce<number>(
    (sum, child) => sum + textWidth(child as Node, size, bots),
    0,
  );
}

/** The cells' font size at the usual text size, and their padding with the line beside them. */
const FONT = 15;
const PADDING = 17;

export function columnWidth(
  cells: ReadonlyArray<Node | undefined>,
  /** How much bigger the person has text set. */
  scale = 1,
  bots?: ReadonlyArray<Mentionable>,
): number {
  const widest = Math.max(0, ...cells.map((c) => (c ? textWidth(c, FONT * scale, bots) : 0)));
  return Math.ceil(Math.min(260 * scale, Math.max(56, widest + PADDING)));
}
