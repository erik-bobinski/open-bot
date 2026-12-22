/**
 * Where the bots' tiles go in a group's avatar: one fills the square, two overlap on the diagonal,
 * three (one over two) or four (the corners) share it like apps in a folder. Where tiles overlap,
 * later ones are in front and the ones behind get a hole there, a little larger than the tile.
 */
export interface Tile {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}
export const MAX_TILES = 4;
/** An avatar's corner radius, as a share of its size (BlobAvatar draws 16 on 64). */
export const TILE_RADIUS = 0.25;

const gapFor = (frame: number) => (2 * frame) / 36;

export function tiles(count: number, frame: number): Tile[] {
  if (count <= 0) return [];
  if (count === 1) return [{ x: 0, y: 0, size: frame }];
  const size = count === 2 ? frame * 0.62 : (frame - gapFor(frame)) / 2;
  const far = frame - size;
  if (count === 2)
    return [
      { x: 0, y: 0, size },
      { x: far, y: far, size },
    ];
  return count === 3
    ? [
        { x: far / 2, y: 0, size },
        { x: 0, y: far, size },
        { x: far, y: far, size },
      ]
    : [
        { x: 0, y: 0, size },
        { x: far, y: 0, size },
        { x: 0, y: far, size },
        { x: far, y: far, size },
      ];
}

export interface Hole extends Tile {
  readonly radius: number;
}

/** The holes in tile `i` for the tiles in front of it, in its own coordinates. */
export function holesFor(layout: ReadonlyArray<Tile>, i: number, frame: number): Hole[] {
  const me = layout[i];
  if (!me) return [];
  const gap = gapFor(frame);
  return layout.slice(i + 1).flatMap((t) => {
    // Apart on either axis (a gap between them already): nothing to cut.
    if (Math.max(Math.abs(t.x - me.x), Math.abs(t.y - me.y)) >= me.size + gap - 0.01) return [];
    return [
      {
        x: t.x - me.x - gap,
        y: t.y - me.y - gap,
        size: t.size + 2 * gap,
        radius: t.size * TILE_RADIUS + gap,
      },
    ];
  });
}

/** A tile with its holes cut out, as an SVG path to fill `evenodd` (web clips with it). */
export function tilePath(size: number, holes: ReadonlyArray<Hole>): string {
  const cut = ({ x, y, size: s, radius: r }: Hole) =>
    `M${x + r} ${y}h${s - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${s - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - s}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - s}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
  return [`M0 0H${size}V${size}H0Z`, ...holes.map(cut)].join("");
}
