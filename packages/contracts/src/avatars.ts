import type { Avatar, AvatarColor, AvatarShape } from "./domain.ts";
import { AVATAR_COLOR_NAMES as COLORS, AVATAR_SHAPES, CREATURES, MORE_CREATURES } from "./looks.ts";

const pick = <T>(items: ReadonlyArray<T>): T => items[Math.floor(Math.random() * items.length)]!;

/**
 * A look for a new bot that nobody has yet, so every one is recognisable at a glance: a shape of its
 * own as long as there are any left (creatures first), and a color of its own too. What's `wanted`
 * is kept where it's free. A wanted color may repeat, unless its shape was taken: a yellow rabbit in
 * place of a second yellow duck is still easy to mix up.
 */
export const unusedAvatar = (
  taken: ReadonlyArray<Avatar>,
  wanted: {
    readonly shape?: AvatarShape | undefined;
    readonly color?: AvatarColor | undefined;
  } = {},
): Avatar => {
  const free = <T>(all: ReadonlyArray<T>, used: (item: T) => boolean) =>
    all.filter((i) => !used(i));
  const shapeTaken = (shape: AvatarShape) => taken.some((a) => a.shape === shape);
  const shapes: ReadonlyArray<ReadonlyArray<AvatarShape>> = [
    wanted.shape ? free([wanted.shape], shapeTaken) : [],
    free(CREATURES, shapeTaken),
    free(MORE_CREATURES, shapeTaken),
    free(AVATAR_SHAPES, shapeTaken),
    [wanted.shape ?? pick(CREATURES)],
  ];
  const shape = pick(shapes.find((list) => list.length > 0)!);
  const colorTaken = (color: AvatarColor) => taken.some((a) => a.color === color);
  const lookTaken = (color: AvatarColor) =>
    taken.some((a) => a.shape === shape && a.color === color);
  const colors: ReadonlyArray<ReadonlyArray<AvatarColor>> = [
    wanted.color
      ? free([wanted.color], (color) =>
          wanted.shape && wanted.shape !== shape ? colorTaken(color) : lookTaken(color),
        )
      : [],
    free(COLORS, colorTaken),
    free(COLORS, lookTaken),
    COLORS,
  ];
  return { shape, color: pick(colors.find((list) => list.length > 0)!) };
};

export const sameAvatar = (a: Avatar, b: Avatar): boolean =>
  a.shape === b.shape && a.color === b.color;
