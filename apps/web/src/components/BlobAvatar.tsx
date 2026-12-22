import type { Avatar, AvatarColor, AvatarShape } from "@open-bot/contracts";
import { blinkOffsetMs, type BlobState } from "@open-bot/client/avatar";
import { makeArt, type SvgKit } from "@open-bot/client/avatarArt";
import { memo, useId } from "react";

export {
  AVATAR_COLORS,
  AVATAR_GROUPS,
  AVATAR_SHAPES,
  blobStateFor,
  type BlobState,
} from "@open-bot/client/avatar";

/**
 * Bot avatar: a colored square tile with a black silhouette carved into it (see avatarArt.tsx).
 * The tile is a still frame; the carved figure inside it is the status indicator. Creatures
 * blink when idle; the figure bobs while the bot works, tilts while it waits for you, slumps
 * after an error, and hops while you hover it (or its row).
 */
const DOM_SVG = {
  Path: "path",
  Circle: "circle",
  Ellipse: "ellipse",
  Rect: "rect",
  Polygon: "polygon",
  Polyline: "polyline",
  G: "g",
} as unknown as SvgKit;
const ART = makeArt(DOM_SVG, "var(--av-ink)");

export const avatarColorVar = (color: AvatarColor): string => `var(--av-${color})`;
export const avatarName = (shape: AvatarShape): string => ART[shape]?.name ?? shape;

/** Spread blinks so a roster doesn't blink in unison. */
const blinkDelay = (seed: string): string => `${-blinkOffsetMs(seed) / 1000}s`;

export const BlobAvatar = memo(function BlobAvatar({
  avatar,
  size = 36,
  state = "idle",
  seed,
  className,
  label,
}: {
  avatar: Avatar;
  size?: number;
  state?: BlobState;
  /** Any stable string (bot id); offsets the idle blink. */
  seed?: string;
  className?: string;
  /** Accessible name; omit for decorative use next to a visible name. */
  label?: string;
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const art = ART[avatar.shape] ?? ART.fox;
  const tile = avatarColorVar(avatar.color);
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={["blob shrink-0", className].filter(Boolean).join(" ")}
      data-state={state}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ ["--blink-delay" as string]: seed ? blinkDelay(seed) : "0s" }}
    >
      <defs>
        <clipPath id={`tile-${id}`}>
          <rect width="64" height="64" rx="16" />
        </clipPath>
      </defs>
      <rect width="64" height="64" rx="16" fill={tile} />
      {/* Faint edge so light tiles (white, sand) still read on light backgrounds. */}
      <rect x="0.5" y="0.5" width="63" height="63" rx="15.5" fill="none" stroke="var(--av-edge)" />
      <g clipPath={`url(#tile-${id})`}>
        <g className="blob-body">
          <g fill="var(--av-ink)">{art.body}</g>
          {art.cut ? <g style={{ color: tile }}>{art.cut}</g> : null}
          {art.eyes ? (
            <g className="blob-eyes">
              {art.eyes.map((eye, i) => (
                <g key={i} className="blob-eye">
                  <g fill={tile}>{eye}</g>
                  {art.pupils?.[i] ? <g fill="var(--av-ink)">{art.pupils[i]}</g> : null}
                </g>
              ))}
            </g>
          ) : null}
        </g>
      </g>
    </svg>
  );
});
