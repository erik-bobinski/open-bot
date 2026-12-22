import type { Avatar, AvatarShape } from "@open-bot/contracts";
import { AVATAR_HEX, AVATAR_INK, blinkOffsetMs, type BlobState } from "@open-bot/client/avatar";
import { makeArt } from "@open-bot/client/avatarArt";
import { isValidElement, memo, useEffect } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Circle, Ellipse, G, Path, Polygon, Polyline, Rect } from "react-native-svg";

import { useIsDark } from "../theme.ts";

export {
  AVATAR_COLORS,
  AVATAR_GROUPS,
  AVATAR_SHAPES,
  blobStateFor,
  type BlobState,
} from "@open-bot/client/avatar";

/**
 * Bot avatar, same art and poses as web (apps/web/src/components/BlobAvatar.tsx + index.css):
 * a still colored tile with a black silhouette carved into it. Creatures blink when idle; the
 * figure bobs while the bot works, sways while it waits, slumps after an error, and hops while
 * you press it (touch's hover). Animations run on the UI thread.
 */
const ART = makeArt({ Path, Circle, Ellipse, Rect, Polygon, Polyline, G }, AVATAR_INK);
export const avatarName = (shape: AvatarShape): string => ART[shape]?.name ?? shape;

/** Vertical centre of the eyes (blinks squash around it), from the art's first eye. */
const eyeCenter = (shape: AvatarShape): number => {
  const eye = ART[shape]?.eyes?.[0];
  if (isValidElement<{ cy?: number }>(eye) && typeof eye.props.cy === "number") return eye.props.cy;
  return 32;
};

const loop = (
  sv: SharedValue<number>,
  ms: number,
  easing: (t: number) => number = Easing.linear,
  delay = 0,
) => {
  sv.set(0);
  sv.set(withDelay(delay, withRepeat(withTiming(1, { duration: ms, easing }), -1, false)));
};

export const BlobAvatar = memo(function BlobAvatar({
  avatar,
  size = 36,
  state = "idle",
  seed,
  hopping = false,
  label,
}: {
  avatar: Avatar;
  size?: number;
  state?: BlobState;
  /** Any stable string (bot id); offsets the idle blink. */
  seed?: string;
  /** Pressed (its row or the avatar itself): perk up and hop, like web's hover. */
  hopping?: boolean;
  label?: string;
}) {
  const dark = useIsDark();
  const reduce = useReducedMotion();
  const art = ART[avatar.shape] ?? ART.fox;
  const tile = AVATAR_HEX[avatar.color] ?? AVATAR_HEX.orange;
  const k = size / 64;
  const animate = !reduce && state !== "still";
  const working = state === "working" || state === "thinking";

  const body = useSharedValue(0);
  const eyes = useSharedValue(0);
  const blink = useSharedValue(0);
  const hop = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(body);
    cancelAnimation(eyes);
    cancelAnimation(blink);
    body.set(0);
    eyes.set(0);
    blink.set(0);
    if (!animate) return;
    if (working) {
      loop(body, 950, Easing.inOut(Easing.ease));
      loop(eyes, 2400, Easing.inOut(Easing.ease));
    } else if (state === "waiting") {
      loop(body, 2800, Easing.inOut(Easing.ease));
      loop(blink, 3200);
    } else if (state === "idle") {
      loop(blink, 6500, Easing.linear, seed ? blinkOffsetMs(seed) : 0);
    }
  }, [animate, working, state, seed, body, eyes, blink]);

  useEffect(() => {
    cancelAnimation(hop);
    hop.set(0);
    if (hopping && animate) loop(hop, 700, Easing.bezier(0.34, 1.4, 0.64, 1).factory());
  }, [hopping, animate, hop]);

  const pose = state;
  const bodyStyle = useAnimatedStyle(() => {
    let ty = 0;
    let sx = 1;
    let sy = 1;
    let rot = 0;
    const h = hop.value;
    if (hopping && !working && h > 0) {
      // blob-hop: up and stretch, land and squash.
      ty = interpolate(h, [0, 0.3, 0.6, 1], [0, -5, 0, 0]);
      sx = interpolate(h, [0, 0.3, 0.6, 1], [1, 0.96, 1.05, 1]);
      sy = interpolate(h, [0, 0.3, 0.6, 1], [1, 1.05, 0.95, 1]);
    } else if (pose === "working" || pose === "thinking") {
      const p = body.value;
      ty = interpolate(p, [0, 0.45, 0.85, 1], [0, -4, 0, 0]);
      sx = interpolate(p, [0, 0.45, 0.85, 1], [1, 0.97, 1.04, 1]);
      sy = interpolate(p, [0, 0.45, 0.85, 1], [1, 1.03, 0.96, 1]);
    } else if (pose === "waiting") {
      rot = interpolate(body.value, [0, 0.5, 1], [-7, 5, -7]);
    } else if (pose === "error") {
      ty = 2;
      rot = -4;
    }
    return {
      transform: [{ translateY: ty * k }, { rotate: `${rot}deg` }, { scaleX: sx }, { scaleY: sy }],
    };
  });

  const eyesStyle = useAnimatedStyle(() => {
    let tx = 0;
    let ty = 0;
    if (hopping && h0(hop.value)) {
      tx = interpolate(hop.value, [0, 0.3, 0.65, 1], [0, -2, 2, 0]);
      ty = interpolate(hop.value, [0, 0.3, 0.65, 1], [0, -1, -1, 0]);
    } else if (pose === "working" || pose === "thinking") {
      tx = interpolate(eyes.value, [0, 0.5, 1], [-2.5, 2.5, -2.5]);
    } else if (pose === "waiting") {
      tx = -1;
      ty = -2.5;
    }
    return { transform: [{ translateX: tx * k }, { translateY: ty * k }] };
  });

  const blinkStyle = useAnimatedStyle(() => {
    const scaleY =
      pose === "error" ? 0.35 : interpolate(blink.value, [0, 0.94, 0.965, 1], [1, 1, 0.12, 1]);
    return { transform: [{ scaleY }] };
  });

  const layer = { position: "absolute", left: 0, top: 0, width: size, height: size } as const;
  const radius = size * (16 / 64);
  const eyeOrigin = `50% ${(eyeCenter(avatar.shape) / 64) * 100}%`;

  return (
    <View
      accessible={!!label}
      accessibilityRole={label ? "image" : undefined}
      accessibilityLabel={label}
      importantForAccessibility={label ? "yes" : "no-hide-descendants"}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        overflow: "hidden",
        backgroundColor: tile,
        borderWidth: dark ? 0 : 0.5,
        // Faint edge so light tiles (white, sand) still read on light backgrounds.
        borderColor: "rgba(20, 20, 20, 0.08)",
        borderCurve: "continuous",
      }}
    >
      <Animated.View style={[layer, { transformOrigin: "50% 100%" }, bodyStyle]}>
        <Svg width={size} height={size} viewBox="0 0 64 64" style={layer}>
          <G fill={AVATAR_INK}>{art.body}</G>
          {art.cut ? <G color={tile}>{art.cut}</G> : null}
        </Svg>
        {art.eyes ? (
          <Animated.View style={[layer, eyesStyle]}>
            <Animated.View style={[layer, { transformOrigin: eyeOrigin }, blinkStyle]}>
              <Svg width={size} height={size} viewBox="0 0 64 64" style={layer}>
                {art.eyes.map((eye, i) => (
                  <G key={i}>
                    <G fill={tile}>{eye}</G>
                    {art.pupils?.[i] ? <G fill={AVATAR_INK}>{art.pupils[i]}</G> : null}
                  </G>
                ))}
              </Svg>
            </Animated.View>
          </Animated.View>
        ) : null}
      </Animated.View>
    </View>
  );
});

function h0(v: number): boolean {
  "worklet";
  return v > 0;
}
