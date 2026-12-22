import { call } from "@open-bot/client/rpc/gateway";
import { useGatewayStream } from "@open-bot/client/rpc/hooks";
import type { GatewayClient } from "@open-bot/client/rpc/session";
import { normalizeUrl } from "@open-bot/client/rpc/settings";
import {
  desktopArg,
  QUALITY,
  useComputerTarget,
  type Fps,
  type Quality,
} from "@open-bot/client/state/computer";
import { useConnection } from "@open-bot/client/state/connection";
import type { ComputerInfo, InputAction } from "@open-bot/contracts";
import * as Haptics from "expo-haptics";
import { Minimize, MonitorOff } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { Icon, Spinner, Text } from "../../components/ui.tsx";
import { SCREEN_PAGE } from "./screenPage.ts";
import {
  IDLE,
  step,
  toDisplay,
  type GestureEvent,
  type GestureStep,
  type PointMapper,
  type Rect,
  type Surface,
  type TouchPt,
} from "./touchInput.ts";
import { WebFrame, type PageMessage, type WebFrameHandle } from "./WebFrame.tsx";

/**
 * `computer.input`, strictly ordered (web's enqueue). The last error shows over the screen while
 * in control; `used` remembers the connection that received input so leaving control releases
 * held keys and buttons on that connection.
 */
export function useInputQueue() {
  const queue = useRef<Promise<void>>(Promise.resolve());
  const used = useRef<GatewayClient | null>(null);
  const [error, setError] = useState<string | null>(null);
  const enqueue = useCallback((action: InputAction) => {
    const releasing = action._tag === "ReleaseAll";
    const client = releasing ? used.current : useConnection.getState().client;
    used.current = releasing ? null : client;
    queue.current = queue.current
      .then(() => {
        if (client && client === useConnection.getState().client)
          return call((c) => c["computer.input"]({ action, ...desktopArg() }));
      })
      .then(
        () => setError(null),
        (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
      );
  }, []);
  return { enqueue, error, used };
}

type Enqueue = (action: InputAction) => void;

const asRect = (v: unknown): Rect | null => {
  const r = v as Rect | null;
  return r && typeof r.width === "number" ? r : null;
};
const asSurface = (v: unknown): Surface | null => {
  const s = v as Surface | null;
  return s && typeof s.display === "string" && typeof s.width === "number" ? s : null;
};
const asTouches = (v: unknown): ReadonlyArray<TouchPt> =>
  Array.isArray(v) ? (v as TouchPt[]) : [];

/**
 * The live remote screen (web's ScreenStage) inside a WebView. View-only unless `control`; then
 * touches become mouse input (touchInput.ts) and go through `enqueue`.
 *
 * Video: H.264 over the gateway's `/stream/screen` WebSocket, decoded with WebCodecs in the page.
 * Fallback: JPEG snapshots over RPC when the WebView has no WebCodecs or the gateway can't encode.
 */
export function ScreenStage({
  info,
  active,
  control,
  display,
  fps,
  quality,
  enqueue,
  onFrame,
  onFrameLost,
}: {
  info: ComputerInfo;
  /** Stream only while on screen. */
  active: boolean;
  control: boolean;
  display: string | null;
  fps: Fps;
  quality: Quality;
  enqueue: Enqueue;
  onFrame: () => void;
  onFrameLost: () => void;
}) {
  const desktop = useComputerTarget((s) => s.desktop);
  const settings = useConnection((s) => s.settings);
  const page = useRef<WebFrameHandle>(null);
  /** null until the page loads; then whether it can decode video. */
  const [pageVideo, setPageVideo] = useState<boolean | null>(null);
  /** Bumps when the page (re)loads, so the stream is (re)started into the new document. */
  const [pageLoads, setPageLoads] = useState(0);
  const [videoFailed, setVideoFailed] = useState(false);
  const useVideo = pageVideo === true && !videoFailed;
  const [painted, setPainted] = useState(false);
  const [stale, setStale] = useState(false);
  const staleRef = useRef(false);
  const setStaleBoth = (on: boolean) => {
    staleRef.current = on;
    setStale(on);
    page.current?.send({ t: "stale", on });
  };
  const [zoomed, setZoomed] = useState(false);
  const [streamNote, setStreamNote] = useState<string | null>(null);
  const lastFrameAt = useRef(0);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;
  const onFrameLostRef = useRef(onFrameLost);
  onFrameLostRef.current = onFrameLost;
  const video = useRef<{ onFrame: () => void; onEnd: (m: PageMessage) => void }>({
    onFrame: () => {},
    onEnd: () => {},
  });

  // ── video transport ──
  const preset = QUALITY[quality];
  useEffect(() => {
    if (!active || !useVideo || !settings || !info.canCapture) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let startup: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let stopped = false;
    const start = () => {
      startup = setTimeout(() => {
        setStreamNote(null);
        setVideoFailed(true);
      }, 8000);
      page.current?.send({
        t: "start",
        ws: normalizeUrl(settings.url).replace(/^http/, "ws"),
        token: settings.token,
        display,
        desktop,
        fps,
        kbps: preset.kbps,
        width: preset.width,
      });
    };
    video.current = {
      onFrame: () => {
        clearTimeout(startup);
        if (failures) {
          failures = 0;
          setStreamNote(null);
        }
      },
      onEnd: (m) => {
        clearTimeout(startup);
        if (stopped) return;
        failures++;
        // Fall back after two attempts without a frame, or on a fatal decoder error.
        if (m.fatal === true || failures >= 2) {
          setStreamNote(null);
          setVideoFailed(true);
          return;
        }
        setStreamNote(`${String(m.reason)}. Reconnecting…`);
        retry = setTimeout(start, 500);
      },
    };
    const frame = page.current;
    start();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(startup);
      frame?.send({ t: "stop" });
    };
  }, [
    active,
    useVideo,
    settings,
    display,
    fps,
    preset.kbps,
    preset.width,
    info.canCapture,
    pageLoads,
    desktop,
  ]);

  // ── JPEG fallback transport ──
  const jpegError = useGatewayStream({
    open: (client) =>
      active && pageVideo !== null && !useVideo && info.canCapture
        ? client["computer.screen"]({
            ...desktopArg(),
            display,
            intervalMs: Math.round(1000 / Math.min(fps, 5)),
            scale: preset.scale,
            quality: preset.quality,
          })
        : null,
    onItem: (frame) =>
      page.current?.send({
        t: "jpeg",
        src: `data:${frame.mime};base64,${frame.data}`,
        display: frame.display,
        width: frame.width,
        height: frame.height,
      }),
    deps: [active, pageVideo, useVideo, info.canCapture, display, fps, quality, pageLoads, desktop],
    retryMs: 3000,
  });

  // ── touch → mouse ──
  const controlRef = useRef(control);
  controlRef.current = control;
  const gesture = useRef<GestureStep["state"]>(IDLE);
  const lastMap = useRef<PointMapper>(() => null);
  const tick = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const apply = useCallback(
    (r: GestureStep, fromTick = false) => {
      const previous = gesture.current;
      gesture.current = r.state;
      for (const a of r.actions) enqueue(a);
      // A long press turning into a right click deserves a tap on the wrist.
      if (fromTick && r.actions.length)
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      if (r.state === previous && r.tickInMs === undefined) return;
      clearTimeout(tick.current);
      if (r.tickInMs !== undefined)
        tick.current = setTimeout(() => {
          if (controlRef.current)
            apply(step(gesture.current, { type: "tick", t: Date.now() }, lastMap.current), true);
        }, r.tickInMs);
    },
    [enqueue],
  );
  useEffect(() => {
    page.current?.send({ t: "mode", control });
    if (!control) {
      clearTimeout(tick.current);
      gesture.current = IDLE;
    }
  }, [control, pageLoads]);
  useEffect(() => () => clearTimeout(tick.current), []);

  const onTouch = (m: PageMessage) => {
    if (!controlRef.current) return;
    const rect = asRect(m.rect);
    const surface = asSurface(m.surface);
    const map: PointMapper = (p, clamp) =>
      rect && surface ? toDisplay(p, rect, surface, clamp) : null;
    lastMap.current = map;
    const event: GestureEvent = {
      type: m.type as "down" | "move" | "up" | "cancel",
      t: Date.now(),
      touches: asTouches(m.touches),
      changed: asTouches(m.changed),
    };
    apply(step(gesture.current, event, map));
  };

  const onMessage = (m: PageMessage) => {
    switch (m.t) {
      case "ready":
        if (lastFrameAt.current) onFrameLostRef.current();
        lastFrameAt.current = 0;
        setPainted(false);
        setPageVideo(m.video === true);
        setPageLoads((n) => n + 1);
        break;
      case "frame":
        if (m.mode === "video") video.current.onFrame();
        if (lastFrameAt.current === 0) setPainted(true);
        lastFrameAt.current = Date.now();
        if (staleRef.current) setStaleBoth(false);
        onFrameRef.current();
        break;
      case "end":
        onFrameLostRef.current();
        video.current.onEnd(m);
        break;
      case "touch":
        onTouch(m);
        break;
      case "zoom":
        setZoomed(m.zoomed === true);
        break;
    }
  };

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      const next = lastFrameAt.current > 0 && Date.now() - lastFrameAt.current > 5000;
      if (next !== staleRef.current) {
        setStaleBoth(next);
        if (next) onFrameLostRef.current();
      }
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  if (!info.canCapture) {
    return (
      <View className="flex-1 items-center justify-center gap-2 px-6">
        <Icon icon={MonitorOff} size={24} color="rgba(255,255,255,0.6)" />
        <Text className="text-[15px] font-medium text-white/90">Screen capture is unavailable</Text>
        <Text className="max-w-sm text-center text-[14px] text-white/60">
          {info.detail || "The gateway can't capture this host's display."}
        </Text>
      </View>
    );
  }

  const error = useVideo ? streamNote : jpegError;
  const note = error
    ? error
    : stale
      ? "Waiting for frames…"
      : pageVideo !== null && !useVideo
        ? "Snapshot mode: this device can't decode video"
        : null;

  return (
    <View className="flex-1">
      <WebFrame
        ref={page}
        html={SCREEN_PAGE}
        baseUrl={settings ? normalizeUrl(settings.url) : undefined}
        onMessage={onMessage}
        label={control ? "Remote screen: you're in control" : "Remote screen (watching)"}
      />

      {!painted ? (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          {error ? (
            <Text className="px-6 text-center text-[14px] text-[#ff8a94]">{error}</Text>
          ) : (
            <View className="flex-row items-center gap-2">
              <Spinner color="rgba(255,255,255,0.6)" />
              <Text className="text-[14px] text-white/60">Connecting</Text>
            </View>
          )}
        </View>
      ) : null}

      {painted && note ? (
        <View pointerEvents="none" className="absolute right-3 bottom-3 left-3 items-end">
          <Text
            numberOfLines={1}
            className="overflow-hidden rounded-full bg-black/70 px-3 py-1 text-[13px] text-white/80"
          >
            {note}
          </Text>
        </View>
      ) : null}

      {zoomed && !control ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fit to screen"
          onPress={() => page.current?.send({ t: "fit" })}
          className="absolute bottom-3 left-3 h-8 flex-row items-center gap-1.5 rounded-full bg-black/70 px-3 active:bg-black/85"
        >
          <Icon icon={Minimize} size={14} color="rgba(255,255,255,0.85)" />
          <Text className="text-[13px] font-medium text-white/85">Fit</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
