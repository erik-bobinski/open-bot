import type { AvatarShape } from "@open-bot/contracts";
import type { ComponentType, ReactNode } from "react";

/**
 * Open Bot's avatar art — original silhouettes drawn for this app on a 64×64 tile.
 *  - `body`: the black silhouette.
 *  - `cut`: details carved back out of it in the tile colour (use `fill`/`stroke`
 *    "currentColor" — the group's colour is the tile).
 *  - `eyes`: carved eyes; each child is one eye and blinks/glances on its own (creatures).
 *  - `pupils`: black dots that move with the eyes.
 *
 * Written once against a small SVG kit so web (DOM `<path>`…) and mobile (react-native-svg)
 * draw exactly the same shapes.
 */
export interface Art {
  readonly name: string;
  readonly body: ReactNode;
  readonly cut?: ReactNode;
  readonly eyes?: ReadonlyArray<ReactNode>;
  readonly pupils?: ReadonlyArray<ReactNode | null>;
}

// oxlint-disable-next-line typescript/no-explicit-any -- DOM tag names and react-native-svg components
type SvgEl = ComponentType<any>;
export interface SvgKit {
  readonly Path: SvgEl;
  readonly Circle: SvgEl;
  readonly Ellipse: SvgEl;
  readonly Rect: SvgEl;
  readonly Polygon: SvgEl;
  readonly Polyline: SvgEl;
  readonly G: SvgEl;
}

/** `ink` is the silhouette colour (a CSS var on web, a hex on mobile). */
export function makeArt(kit: SvgKit, ink: string): Record<AvatarShape, Art> {
  const { Path, Circle, Ellipse, Rect, Polygon, Polyline, G } = kit;
  const INK = ink;
  const stroke = (width: number) =>
    ({ fill: "none", stroke: "currentColor", strokeWidth: width, strokeLinecap: "round" }) as const;
  const inkStroke = (width: number) =>
    ({
      fill: "none",
      stroke: INK,
      strokeWidth: width,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    }) as const;

  return {
    // ── creatures ────────────────────────────────────────────────────────────────
    fox: {
      name: "Fox",
      body: <Path d="M13 15 L24 25 Q32 21 40 25 L51 15 L50 33 Q46 44 32 51 Q18 44 14 33 Z" />,
      eyes: [
        <Ellipse key="l" cx="25" cy="33" rx="3.3" ry="2.1" transform="rotate(20 25 33)" />,
        <Ellipse key="r" cx="39" cy="33" rx="3.3" ry="2.1" transform="rotate(-20 39 33)" />,
      ],
    },
    owl: {
      name: "Owl",
      body: (
        <Path d="M17 20 L21 11 L28 18 L36 18 L43 11 L47 20 L47 39 Q47 53 32 53 Q17 53 17 39 Z" />
      ),
      cut: <Path d="M32 35 l-3 4 h6 z" fill="currentColor" />,
      eyes: [
        <Circle key="l" cx="25.5" cy="29" r="6" />,
        <Circle key="r" cx="38.5" cy="29" r="6" />,
      ],
      pupils: [
        <Circle key="l" cx="25.5" cy="29" r="2.6" />,
        <Circle key="r" cx="38.5" cy="29" r="2.6" />,
      ],
    },
    cat: {
      name: "Cat",
      body: (
        <Path d="M15 24 L15 11 L26 18 Q32 16 38 18 L49 11 L49 24 Q53 32 49 41 Q43 51 32 51 Q21 51 15 41 Q11 32 15 24 Z" />
      ),
      eyes: [
        <Ellipse key="l" cx="25" cy="31" rx="2.7" ry="4.1" />,
        <Ellipse key="r" cx="39" cy="31" rx="2.7" ry="4.1" />,
      ],
    },
    rabbit: {
      name: "Rabbit",
      body: (
        <>
          <Ellipse cx="25" cy="19" rx="5" ry="12" />
          <Ellipse cx="39" cy="19" rx="5" ry="12" />
          <Circle cx="32" cy="39" r="14" />
        </>
      ),
      eyes: [
        <Circle key="l" cx="26.5" cy="37" r="2.5" />,
        <Circle key="r" cx="37.5" cy="37" r="2.5" />,
      ],
    },
    bear: {
      name: "Bear",
      body: (
        <>
          <Circle cx="19" cy="21" r="7" />
          <Circle cx="45" cy="21" r="7" />
          <Circle cx="32" cy="35" r="16" />
        </>
      ),
      cut: (
        <>
          <Ellipse cx="32" cy="41" rx="6" ry="4.5" fill="currentColor" />
          <Ellipse cx="32" cy="39.6" rx="2.4" ry="1.6" fill={INK} />
        </>
      ),
      eyes: [
        <Circle key="l" cx="26" cy="32" r="2.5" />,
        <Circle key="r" cx="38" cy="32" r="2.5" />,
      ],
    },
    frog: {
      name: "Frog",
      body: (
        <>
          <Circle cx="21" cy="24" r="8" />
          <Circle cx="43" cy="24" r="8" />
          <Ellipse cx="32" cy="38" rx="21" ry="13" />
        </>
      ),
      cut: <Path d="M22 42 Q32 47 42 42" {...stroke(2.4)} />,
      eyes: [
        <Circle key="l" cx="21" cy="24" r="3.3" />,
        <Circle key="r" cx="43" cy="24" r="3.3" />,
      ],
    },
    dog: {
      name: "Dog",
      body: (
        <>
          <Ellipse cx="16" cy="31" rx="6" ry="12.5" transform="rotate(16 16 31)" />
          <Ellipse cx="48" cy="31" rx="6" ry="12.5" transform="rotate(-16 48 31)" />
          <Ellipse cx="32" cy="34" rx="15" ry="17" />
        </>
      ),
      cut: (
        <>
          <Ellipse cx="32" cy="42" rx="7" ry="5" fill="currentColor" />
          <Ellipse cx="32" cy="40" rx="2.8" ry="2" fill={INK} />
        </>
      ),
      eyes: [
        <Circle key="l" cx="26" cy="31" r="2.5" />,
        <Circle key="r" cx="38" cy="31" r="2.5" />,
      ],
    },
    mouse: {
      name: "Mouse",
      body: (
        <>
          <Circle cx="18" cy="21" r="10" />
          <Circle cx="46" cy="21" r="10" />
          <Ellipse cx="32" cy="38" rx="14" ry="14" />
        </>
      ),
      cut: (
        <>
          <Circle cx="18" cy="21" r="5" fill="currentColor" />
          <Circle cx="46" cy="21" r="5" fill="currentColor" />
        </>
      ),
      eyes: [
        <Circle key="l" cx="27" cy="37" r="2.4" />,
        <Circle key="r" cx="37" cy="37" r="2.4" />,
      ],
    },
    robot: {
      name: "Robot",
      body: (
        <>
          <Circle cx="32" cy="11" r="4" />
          <Rect x="30.25" y="12" width="3.5" height="10" />
          <Rect x="13" y="20" width="38" height="31" rx="9" />
          <Rect x="7" y="29" width="5" height="12" rx="2.5" />
          <Rect x="52" y="29" width="5" height="12" rx="2.5" />
        </>
      ),
      cut: <Rect x="24" y="41.5" width="16" height="3.4" rx="1.7" fill="currentColor" />,
      eyes: [
        <Circle key="l" cx="24" cy="32" r="4.2" />,
        <Circle key="r" cx="40" cy="32" r="4.2" />,
      ],
    },
    penguin: {
      name: "Penguin",
      body: (
        <>
          <Ellipse cx="32" cy="32" rx="16.5" ry="21" />
          <Ellipse cx="14.5" cy="38" rx="3.6" ry="10" transform="rotate(16 14.5 38)" />
          <Ellipse cx="49.5" cy="38" rx="3.6" ry="10" transform="rotate(-16 49.5 38)" />
        </>
      ),
      cut: (
        <>
          <Path
            d="M32 25 Q27 17 22.5 22 Q18.5 27 22 32 Q20 49 32 49 Q44 49 42 32 Q45.5 27 41.5 22 Q37 17 32 25 Z"
            fill="currentColor"
          />
          <Path d="M27.5 31 L36.5 31 L32 36.5 Z" fill={INK} />
        </>
      ),
      eyes: [
        <Circle key="l" cx="26" cy="26" r="2.6" />,
        <Circle key="r" cx="38" cy="26" r="2.6" />,
      ],
      pupils: [
        <Circle key="l" cx="26" cy="26" r="2.3" />,
        <Circle key="r" cx="38" cy="26" r="2.3" />,
      ],
    },
    panda: {
      name: "Panda",
      body: (
        <>
          <Circle cx="17" cy="19" r="7" />
          <Circle cx="47" cy="19" r="7" />
          <Circle cx="32" cy="34" r="17" {...inkStroke(3.4)} />
          <Ellipse cx="24.5" cy="33" rx="4.6" ry="6" transform="rotate(28 24.5 33)" />
          <Ellipse cx="39.5" cy="33" rx="4.6" ry="6" transform="rotate(-28 39.5 33)" />
          <Ellipse cx="32" cy="41" rx="3.2" ry="2.2" />
        </>
      ),
      eyes: [
        <Circle key="l" cx="25" cy="32" r="1.9" />,
        <Circle key="r" cx="39" cy="32" r="1.9" />,
      ],
    },
    koala: {
      name: "Koala",
      body: (
        <>
          <Circle cx="15.5" cy="25" r="9.5" />
          <Circle cx="48.5" cy="25" r="9.5" />
          <Ellipse cx="32" cy="35" rx="16" ry="16.5" />
        </>
      ),
      cut: (
        <>
          <Circle cx="14" cy="25" r="4.2" fill="currentColor" />
          <Circle cx="50" cy="25" r="4.2" fill="currentColor" />
          <Ellipse cx="32" cy="38" rx="4.4" ry="6.4" fill="currentColor" />
        </>
      ),
      eyes: [
        <Circle key="l" cx="23.5" cy="32" r="2.5" />,
        <Circle key="r" cx="40.5" cy="32" r="2.5" />,
      ],
    },
    octopus: {
      name: "Octopus",
      body: (
        <>
          <Path d="M15 40 Q12 10 32 10 Q52 10 49 40 Z" />
          <Path d="M19 38 Q19 49 10 48" {...inkStroke(6.5)} />
          <Path d="M27.5 40 Q28 52 21 54" {...inkStroke(6.5)} />
          <Path d="M36.5 40 Q36 52 43 54" {...inkStroke(6.5)} />
          <Path d="M45 38 Q45 49 54 48" {...inkStroke(6.5)} />
        </>
      ),
      cut: <Path d="M28.5 36 Q32 39 35.5 36" {...stroke(2.2)} />,
      eyes: [
        <Circle key="l" cx="25" cy="28" r="3.6" />,
        <Circle key="r" cx="39" cy="28" r="3.6" />,
      ],
    },
    whale: {
      name: "Whale",
      body: (
        <>
          <Path d="M7 39 Q7 24 24 24 Q39 24 45 35 Q49 34 48.5 28 Q41 26 41 18 Q48.5 17.5 51.5 23 Q54.5 17.5 61 18 Q61 26 55 28 Q57 52 35 52 L20 52 Q7 52 7 39 Z" />
          <Path d="M22 19 Q22 11.5 16 11.5" {...inkStroke(3)} />
          <Path d="M22 19 Q22 11.5 28 11.5" {...inkStroke(3)} />
        </>
      ),
      cut: <Path d="M9 42.5 Q18 47.5 28 42.5" {...stroke(2.4)} />,
      eyes: [<Circle key="l" cx="20" cy="34.5" r="2.7" />],
    },
    bee: {
      name: "Bee",
      body: (
        <>
          <Ellipse cx="32" cy="17.5" rx="6.5" ry="10.5" transform="rotate(-24 32 17.5)" />
          <Ellipse cx="44" cy="18.5" rx="6" ry="9.5" transform="rotate(26 44 18.5)" />
          <Ellipse cx="32" cy="39" rx="21" ry="14" />
          <Path d="M51 36 L59 39 L51 42 Z" />
          <Path d="M17 28 Q15 21 9.5 21" {...inkStroke(2.6)} />
        </>
      ),
      cut: (
        <>
          <Path d="M30.5 24.5 Q34.5 39 30.5 53.5" {...stroke(4.4)} strokeLinecap="butt" />
          <Path d="M41 26 Q45 39 41 52" {...stroke(4.4)} strokeLinecap="butt" />
        </>
      ),
      eyes: [<Circle key="l" cx="20.5" cy="36.5" r="2.8" />],
    },
    duck: {
      name: "Duck",
      body: (
        <>
          <Circle cx="25" cy="22" r="12" />
          <Path d="M15 19 L4.5 24.5 Q8 30.5 17 29 Z" />
          <Path d="M17 31 Q8 37 10 43 Q13 53 28 53 L40 53 Q58 52 58 30 Q51 30 46 35 Q40 38 34 30 Z" />
        </>
      ),
      cut: <Path d="M27 42 Q35 49 44 41" {...stroke(2.6)} />,
      eyes: [<Circle key="l" cx="23.5" cy="20" r="2.7" />],
    },

    // ── objects ──────────────────────────────────────────────────────────────────
    rocket: {
      name: "Rocket",
      body: (
        <Path d="M32 7 Q45 19 43 38 L48 47 L39 45 L36 51 L28 51 L25 45 L16 47 L21 38 Q19 19 32 7 Z" />
      ),
      cut: <Circle cx="32" cy="26" r="4.5" fill="currentColor" />,
    },
    moon: {
      name: "Moon",
      body: <Circle cx="31" cy="33" r="19" />,
      cut: <Circle cx="41" cy="25" r="15" fill="currentColor" />,
    },
    mushroom: {
      name: "Mushroom",
      body: (
        <>
          <Path d="M9 33 Q9 13 32 13 Q55 13 55 33 Z" />
          <Rect x="25" y="31" width="14" height="20" rx="4" />
        </>
      ),
      cut: (
        <G fill="currentColor">
          <Circle cx="22" cy="24" r="3.4" />
          <Circle cx="36" cy="20" r="2.6" />
          <Circle cx="44" cy="27" r="2.2" />
        </G>
      ),
    },
    ghost: {
      name: "Ghost",
      body: (
        <Path d="M17 51 L17 28 Q17 11 32 11 Q47 11 47 28 L47 51 L42 46 L37 51 L32 46 L27 51 L22 46 Z" />
      ),
      eyes: [
        <Ellipse key="l" cx="26" cy="29" rx="3" ry="4.2" />,
        <Ellipse key="r" cx="38" cy="29" rx="3" ry="4.2" />,
      ],
    },
    key: {
      name: "Key",
      body: (
        <>
          <Circle cx="22" cy="28" r="12" />
          <Rect x="30" y="25" width="25" height="6" rx="2" />
          <Rect x="44" y="30" width="5" height="8" rx="1.5" />
          <Rect x="51" y="30" width="4" height="6" rx="1.5" />
        </>
      ),
      cut: <Circle cx="20" cy="28" r="4.5" fill="currentColor" />,
    },
    leaf: {
      name: "Leaf",
      body: <Path d="M13 51 Q12 17 51 13 Q52 49 13 51 Z" />,
      cut: <Path d="M16 48 Q30 34 44 20" {...stroke(2.6)} />,
    },
    bolt: { name: "Bolt", body: <Polygon points="37,7 17,36 30,36 26,57 47,25 34,25 40,7" /> },
    anchor: {
      name: "Anchor",
      body: (
        <>
          <Circle cx="32" cy="14" r="5" {...inkStroke(4)} />
          <Rect x="29.5" y="18" width="5" height="33" rx="2.5" />
          <Rect x="21" y="24" width="22" height="5" rx="2.5" />
          <Path d="M13 37 Q15 52 32 53 Q49 52 51 37" {...inkStroke(5)} />
          <Path d="M8 40 L13 31 L18 40 Z" />
          <Path d="M46 40 L51 31 L56 40 Z" />
        </>
      ),
    },

    // ── marks ────────────────────────────────────────────────────────────────────
    prompt: {
      name: "Prompt",
      body: (
        <>
          <Path d="M13 19 L27 32 L13 45" {...inkStroke(7)} />
          <Rect x="32" y="40" width="20" height="7" rx="3.5" />
        </>
      ),
    },
    keyhole: {
      name: "Keyhole",
      body: (
        <>
          <Circle cx="32" cy="25" r="11" />
          <Path d="M26 30 L22 52 L42 52 L38 30 Z" />
        </>
      ),
    },
    spark: {
      name: "Spark",
      body: <Path d="M32 7 Q35 29 57 32 Q35 35 32 57 Q29 35 7 32 Q29 29 32 7 Z" />,
    },
    gem: {
      name: "Gem",
      body: <Polygon points="18,14 46,14 57,27 32,55 7,27" />,
      cut: (
        <>
          <Polyline points="7,27 57,27" {...stroke(2.4)} />
          <Polyline points="24,27 32,55 40,27" {...stroke(2.4)} strokeLinejoin="round" />
        </>
      ),
    },
    peak: {
      name: "Peak",
      body: <Polygon points="6,52 24,22 32,34 42,15 58,52" />,
      cut: <Polygon points="42,15 36.5,26 40,24 43,28 47.5,25" fill="currentColor" />,
    },
    pine: {
      name: "Pine",
      body: (
        <>
          <Polygon points="32,7 46,26 39,26 51,41 13,41 25,26 18,26" />
          <Rect x="28.5" y="40" width="7" height="13" rx="1.5" />
        </>
      ),
    },
    flame: {
      name: "Flame",
      body: (
        <Path d="M32 7 Q44 21 42 33 Q46 30 46 25 Q53 36 49 45 Q45 55 32 55 Q19 55 15 45 Q11 33 23 22 Q23 30 28 32 Q25 18 32 7 Z" />
      ),
      cut: (
        <Path
          d="M32 36 Q38 42 36 48 Q34 52 32 52 Q28 52 28 47 Q28 42 32 36 Z"
          fill="currentColor"
        />
      ),
    },
    orbit: {
      name: "Orbit",
      body: (
        <>
          <Circle cx="32" cy="32" r="10" />
          <Ellipse
            cx="32"
            cy="32"
            rx="24"
            ry="9.5"
            transform="rotate(-28 32 32)"
            {...inkStroke(3.5)}
          />
          <Circle cx="52.5" cy="21" r="4.2" />
        </>
      ),
    },
  };
}
