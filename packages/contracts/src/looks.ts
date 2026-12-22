/**
 * Bot avatars: a colored square tile with a black silhouette carved into it (original art,
 * packages/client/src/avatarArt.tsx). Creatures are the default; objects and marks are
 * there for anyone who wants something else.
 */
export const CREATURES = ["fox", "owl", "cat", "rabbit", "bear", "frog", "dog", "mouse"] as const;
export const MORE_CREATURES = [
  "robot",
  "penguin",
  "panda",
  "koala",
  "octopus",
  "whale",
  "bee",
  "duck",
] as const;
export const OBJECTS = [
  "rocket",
  "moon",
  "mushroom",
  "ghost",
  "key",
  "leaf",
  "bolt",
  "anchor",
] as const;
export const MARKS = [
  "prompt",
  "keyhole",
  "spark",
  "gem",
  "peak",
  "pine",
  "flame",
  "orbit",
] as const;

export const AVATAR_SHAPES = [...CREATURES, ...MORE_CREATURES, ...OBJECTS, ...MARKS] as const;

export const AVATAR_COLOR_NAMES = [
  "white",
  "orange",
  "purple",
  "blue",
  "green",
  "red",
  "pink",
  "yellow",
  "teal",
  "sand",
  "gray",
] as const;
