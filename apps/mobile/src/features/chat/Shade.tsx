import { View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useColors } from "../../theme.ts";

/** How far a shade reaches past what floats on it. */
export const SHADE_REACH = 44;

/** The same fade as web's .chat-header (apps/web/src/index.css): offset, opacity. */
const STOPS = [
  [0, 0.5],
  [0.22, 0.46],
  [0.46, 0.34],
  [0.7, 0.16],
  [0.87, 0.05],
  [1, 0],
] as const;

/** Behind what floats over the chat: strongest at that edge of the screen, gone at the other end. */
export function Shade({ edge, height }: { edge: "top" | "bottom"; height: number }) {
  const { shade } = useColors();
  const top = edge === "top";
  return (
    <View
      pointerEvents="none"
      className="absolute inset-x-0"
      style={top ? { top: 0, height } : { bottom: 0, height }}
    >
      {/* A new one for each height: it keeps drawing at the size it first had. */}
      <Svg key={height} width="100%" height="100%">
        <Defs>
          <LinearGradient id={`shade-${edge}`} x1="0" y1={top ? 0 : 1} x2="0" y2={top ? 1 : 0}>
            {STOPS.map(([offset, opacity]) => (
              <Stop key={offset} offset={offset} stopColor={shade} stopOpacity={opacity} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#shade-${edge})`} />
      </Svg>
    </View>
  );
}
