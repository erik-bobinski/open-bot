import type { ComputerInfo, InputAction, MouseButton, ScreenFrame } from "@open-bot/contracts";
import { MonitorOff } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import { cx, Spinner } from "../../components/ui.tsx";
import { call } from "@open-bot/client/rpc/gateway";
import { useGatewayStream } from "@open-bot/client/rpc/hooks";
import {
  desktopArg,
  QUALITY,
  useComputerTarget,
  type Fps,
  type Quality,
} from "@open-bot/client/state/computer";
import { useConnection } from "@open-bot/client/state/connection";
import { keyPress, wheelLines } from "@open-bot/client/lib/keymap";
import { openVideoStream, videoSupported, type VideoConfig } from "./videoStream.ts";

const SCROLL_THROTTLE_MS = 30;

const isMacClient = (): boolean => {
  try {
    return window.openBot?.platform === "darwin" || /Mac/.test(navigator.platform);
  } catch {
    return false;
  }
};

const BUTTONS: Record<number, MouseButton> = { 0: "left", 1: "middle", 2: "right" };

/** What the stage is drawing, in the remote display's logical coordinate space. */
interface Surface {
  readonly display: string;
  readonly width: number;
  readonly height: number;
}

/**
 * The live remote screen. View-only ("Watching") unless `control` is on; then the pointer
 * (press / move / release, so drags work), wheel and physical keys are forwarded in order.
 *
 * Video: H.264 over a dedicated WebSocket, decoded by WebCodecs (≈30–60 fps, low latency).
 * Fallback: JPEG snapshots over RPC when WebCodecs or the encoder isn't available.
 */
export function ScreenStage({
  info,
  active,
  control,
  display,
  fps,
  quality,
  onFrame,
}: {
  info: ComputerInfo;
  /** Stream only while visible. */
  active: boolean;
  control: boolean;
  display: string | null;
  fps: Fps;
  quality: Quality;
  onFrame?: () => void;
}) {
  const settings = useConnection((s) => s.settings);
  const desktop = useComputerTarget((s) => s.desktop);
  const [videoFailed, setVideoFailed] = useState(false);
  const useVideo = videoSupported() && !videoFailed;
  const [surface, setSurface] = useState<Surface | null>(null);
  const [painted, setPainted] = useState(false);
  const [jpeg, setJpeg] = useState<ScreenFrame | null>(null);
  const [stale, setStale] = useState(false);
  const [streamNote, setStreamNote] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const surfaceRef = useRef<Surface | null>(null);
  const lastFrameAt = useRef(0);
  const useVideoRef = useRef(useVideo);
  const onFrameRef = useRef(onFrame);
  useEffect(() => {
    onFrameRef.current = onFrame;
    useVideoRef.current = useVideo;
  });

  const markFrame = useCallback(() => {
    if (lastFrameAt.current === 0) setPainted(true);
    lastFrameAt.current = Date.now();
    onFrameRef.current?.();
  }, []);

  // ── video transport ──
  const preset = QUALITY[quality];
  useEffect(() => {
    const target = canvas.current;
    if (!active || !useVideo || !settings || !target || !info.canCapture) return;
    let stop: (() => void) | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const start = () => {
      stop = openVideoStream({
        settings,
        display,
        desktop,
        fps,
        kbps: preset.kbps,
        width: preset.width,
        canvas: target,
        onConfig: (c: VideoConfig) => {
          failures = 0;
          setStreamNote(null);
          const next = { display: c.display, width: c.displayWidth, height: c.displayHeight };
          surfaceRef.current = next;
          setSurface(next);
        },
        onFrame: markFrame,
        onEnd: (reason, retryable) => {
          failures++;
          // Refused twice before any config: this gateway can't do video, fall back to JPEG.
          if (!retryable && failures >= 2) {
            setVideoFailed(true);
            return;
          }
          setStreamNote(`${reason}. Reconnecting…`);
          retry = setTimeout(start, Math.min(5000, 500 * failures));
        },
      });
    };
    start();
    return () => {
      clearTimeout(retry);
      stop?.();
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
    markFrame,
    desktop,
  ]);

  // ── JPEG fallback transport ──
  const jpegError = useGatewayStream({
    open: (client) =>
      active && !useVideo && info.canCapture
        ? client["computer.screen"]({
            ...(desktop ? { desktop } : {}),
            display,
            intervalMs: Math.round(1000 / Math.min(fps, 5)),
            scale: preset.scale,
            quality: preset.quality,
          })
        : null,
    onItem: (next) => {
      const s = { display: next.display, width: next.width, height: next.height };
      surfaceRef.current = s;
      setSurface(s);
      setJpeg(next);
      markFrame();
    },
    deps: [active, useVideo, info.canCapture, display, fps, quality, desktop],
    retryMs: 3000,
  });

  // ── input pipeline: strictly ordered ──
  const queue = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback((action: InputAction) => {
    queue.current = queue.current
      .then(() => call((c) => c["computer.input"]({ action, ...desktopArg() })))
      .then(
        () => setInputError(null),
        (e: unknown) => setInputError(e instanceof Error ? e.message : String(e)),
      );
  }, []);

  /** Client point → display-local pixels of what's on screen. Reads refs only. */
  const toDisplay = useCallback((e: { clientX: number; clientY: number }) => {
    const el = useVideoRef.current ? canvas.current : img.current;
    const s = surfaceRef.current;
    if (!el || !s) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = Math.round(((e.clientX - rect.left) / rect.width) * s.width);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * s.height);
    return {
      display: s.display,
      x: Math.min(s.width - 1, Math.max(0, x)),
      y: Math.min(s.height - 1, Math.max(0, y)),
    };
  }, []);

  // Pointer moves are coalesced to one per animation frame.
  const pendingMove = useRef<{ clientX: number; clientY: number } | null>(null);
  const moveFrame = useRef<number | null>(null);
  const lastSent = useRef("");
  const flushMove = useCallback(() => {
    moveFrame.current = null;
    const p = pendingMove.current;
    pendingMove.current = null;
    if (!p) return;
    const point = toDisplay(p);
    if (!point) return;
    const key = `${point.x},${point.y}`;
    if (key === lastSent.current) return;
    lastSent.current = key;
    enqueue({ _tag: "Move", ...point });
  }, [enqueue, toDisplay]);
  const cancelMoveFrame = () => {
    if (moveFrame.current !== null) cancelAnimationFrame(moveFrame.current);
    moveFrame.current = null;
  };

  const pressed = useRef(new Set<number>());
  /** The keys held here → the key held there (they can differ: see keyPress). */
  const keysDown = useRef(new Map<string, number>());

  const releaseAll = useCallback(() => {
    if (pressed.current.size === 0 && keysDown.current.size === 0) return;
    pressed.current.clear();
    keysDown.current.clear();
    enqueue({ _tag: "ReleaseAll" });
  }, [enqueue]);

  // Leaving control (or unmounting / the window losing focus) never leaves keys or buttons held.
  useEffect(() => {
    if (!control) releaseAll();
    else requestAnimationFrame(() => viewport.current?.focus());
  }, [control, releaseAll]);
  useEffect(() => {
    const onBlur = () => releaseAll();
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      releaseAll();
    };
  }, [releaseAll]);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (!control) return;
    const button = BUTTONS[e.button];
    const point = toDisplay(e);
    if (!button || !point) return;
    e.preventDefault();
    viewport.current?.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    cancelMoveFrame();
    pendingMove.current = null;
    pressed.current.add(e.button);
    lastSent.current = `${point.x},${point.y}`;
    enqueue({ _tag: "Button", ...point, button, down: true });
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (!control) return;
    pendingMove.current = { clientX: e.clientX, clientY: e.clientY };
    if (moveFrame.current === null) moveFrame.current = requestAnimationFrame(flushMove);
  };
  const onPointerUp = (e: PointerEvent<HTMLElement>) => {
    if (!control || !pressed.current.has(e.button)) return;
    const button = BUTTONS[e.button];
    const point = toDisplay(e);
    if (!button || !point) return;
    e.preventDefault();
    cancelMoveFrame();
    pendingMove.current = null;
    pressed.current.delete(e.button);
    lastSent.current = `${point.x},${point.y}`;
    enqueue({ _tag: "Button", ...point, button, down: false });
  };

  // Wheel needs a non-passive listener to stop the page from scrolling.
  const scrollAcc = useRef(0);
  const scrollAt = useRef<{ clientX: number; clientY: number } | null>(null);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const el = viewport.current;
    if (!el || !control) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      scrollAcc.current += wheelLines(e);
      scrollAt.current = { clientX: e.clientX, clientY: e.clientY };
      if (scrollTimer.current !== undefined) return;
      scrollTimer.current = setTimeout(() => {
        scrollTimer.current = undefined;
        const dy = Math.trunc(scrollAcc.current);
        scrollAcc.current -= dy;
        if (dy === 0) return;
        const point = scrollAt.current ? toDisplay(scrollAt.current) : null;
        enqueue({
          _tag: "Scroll",
          dy,
          display: point ? point.display : null,
          x: point ? point.x : null,
          y: point ? point.y : null,
        });
      }, SCROLL_THROTTLE_MS);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [control, enqueue, toDisplay]);

  const macKeys = isMacClient();
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!control) return;
    // ⌘V / Ctrl+V pastes *this* computer's clipboard (typed out) via the paste event.
    if (e.code === "KeyV" && (macKeys ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    const press = keyPress(e, macKeys);
    if (press?.kind === "code") {
      // The remote app auto-repeats on its own while the key stays down.
      if (e.repeat && keysDown.current.has(e.code)) return;
      keysDown.current.set(e.code, press.code);
      enqueue({ _tag: "KeyCode", code: press.code, down: true });
    } else if (press) {
      enqueue({ _tag: "Type", text: press.text });
    }
  };
  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!control) return;
    const code = keysDown.current.get(e.code);
    if (code === undefined) return;
    e.preventDefault();
    keysDown.current.delete(e.code);
    enqueue({ _tag: "KeyCode", code, down: false });
  };

  useEffect(
    () => () => {
      clearTimeout(scrollTimer.current);
      if (moveFrame.current !== null) cancelAnimationFrame(moveFrame.current);
    },
    [],
  );

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setStale(Date.now() - lastFrameAt.current > 5000), 1000);
    return () => clearInterval(id);
  }, [active]);

  if (!info.canCapture) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-white/60">
        <MonitorOff className="size-6 [stroke-width:1.5]" />
        <div className="text-[14px] font-medium text-white/90">Screen capture is unavailable</div>
        <div className="max-w-sm text-[13px]">
          {info.detail || "The gateway can't capture this host's display."}
        </div>
      </div>
    );
  }

  const hasPicture = useVideo ? surface !== null && painted : jpeg !== null;
  const surfaceClass = cx(
    "max-h-full max-w-full rounded-xl select-none touch-none",
    control
      ? "cursor-default shadow-[0_0_0_2px_var(--purple)]"
      : "cursor-default shadow-[0_0_0_0.5px_rgb(255_255_255/0.12)]",
    stale && "opacity-70",
  );
  const pointerHandlers = {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: onPointerUp,
  };
  const error = useVideo ? streamNote : jpegError;

  return (
    <div
      ref={viewport}
      tabIndex={control ? 0 : -1}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onPaste={(e) => {
        if (!control) return;
        const text = e.clipboardData.getData("text/plain");
        if (text) {
          e.preventDefault();
          enqueue({ _tag: "Type", text });
        }
      }}
      onContextMenu={(e) => control && e.preventDefault()}
      aria-label={control ? "Remote screen: you're in control" : "Remote screen (watching)"}
      className="relative flex h-full min-h-0 w-full items-center justify-center overflow-hidden outline-none focus-visible:outline-none"
    >
      {useVideo ? (
        <canvas
          ref={canvas}
          data-screen
          aria-label={`Screen of ${info.hostname}`}
          {...pointerHandlers}
          className={cx(surfaceClass, !hasPicture && "invisible absolute")}
          style={surface ? { aspectRatio: `${surface.width} / ${surface.height}` } : undefined}
        />
      ) : jpeg ? (
        <img
          ref={img}
          data-screen
          src={`data:${jpeg.mime};base64,${jpeg.data}`}
          alt={`Screen of ${info.hostname}`}
          draggable={false}
          {...pointerHandlers}
          className={surfaceClass}
        />
      ) : null}

      {!hasPicture ? (
        error ? (
          <div className="px-6 text-center text-[13px] text-[#ff8a94]">{error}</div>
        ) : (
          <div className="flex items-center gap-2 text-[13px] text-white/60">
            <Spinner /> Connecting
          </div>
        )
      ) : null}

      {inputError && control ? (
        <div className="absolute bottom-3 left-1/2 max-w-[calc(100%-24px)] -translate-x-1/2 truncate rounded-full bg-[#c21d2e] px-3 py-1 text-[12px] text-white">
          {inputError}
        </div>
      ) : null}
      {error && hasPicture ? (
        <div className="absolute right-3 bottom-3 max-w-[calc(100%-24px)] truncate rounded-full bg-black/70 px-3 py-1 text-[12px] text-white/80">
          {error}
        </div>
      ) : stale && hasPicture ? (
        <div className="absolute right-3 bottom-3 rounded-full bg-black/70 px-3 py-1 text-[12px] text-white/80">
          Waiting for frames…
        </div>
      ) : !useVideo && hasPicture ? (
        <div className="absolute right-3 bottom-3 rounded-full bg-black/60 px-3 py-1 text-[12px] text-white/70">
          Snapshot mode: this device can't decode video
        </div>
      ) : null}
    </div>
  );
}
