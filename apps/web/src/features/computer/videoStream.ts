import { normalizeUrl, type ConnectionSettings } from "@open-bot/client/rpc/settings";

/**
 * Low-latency H.264 from the gateway's `/stream/screen` WebSocket, decoded with WebCodecs and
 * painted straight onto a canvas. See apps/gateway/src/screenStream.ts for the wire format.
 */
export interface VideoConfig {
  readonly display: string;
  /** Encoded size. */
  readonly width: number;
  readonly height: number;
  /** Logical display size: input coordinates live in this space. */
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly fps: number;
  readonly encoder: string;
}

export const videoSupported = (): boolean =>
  typeof window !== "undefined" && typeof window.VideoDecoder === "function";

/** `avc1.PPCCLL` from the SPS NAL unit inside a keyframe. */
export function codecFromKeyframe(au: Uint8Array): string | null {
  for (let i = 0; i + 7 < au.length; i++) {
    if (au[i] === 0 && au[i + 1] === 0 && au[i + 2] === 1 && (au[i + 3]! & 0x1f) === 7) {
      const hex = (n: number) => n.toString(16).padStart(2, "0");
      return `avc1.${hex(au[i + 4]!)}${hex(au[i + 5]!)}${hex(au[i + 6]!)}`;
    }
  }
  return null;
}

export interface VideoStreamOptions {
  readonly settings: ConnectionSettings;
  readonly display: string | null;
  /** A bot's own desktop (its id); absent = the host's. */
  readonly desktop?: string | null;
  readonly fps: number;
  readonly kbps: number;
  /** Encoded width; null = native. */
  readonly width: number | null;
  readonly canvas: HTMLCanvasElement;
  readonly onConfig: (config: VideoConfig) => void;
  readonly onFrame: () => void;
  /** Fatal for this connection (caller decides whether to retry or fall back). */
  readonly onEnd: (reason: string, retryable: boolean) => void;
}

export function openVideoStream(o: VideoStreamOptions): () => void {
  const base = normalizeUrl(o.settings.url).replace(/^http/, "ws");
  const q = new URLSearchParams({
    token: o.settings.token,
    fps: String(o.fps),
    kbps: String(o.kbps),
    ...(o.display ? { display: o.display } : {}),
    ...(o.desktop ? { desktop: o.desktop } : {}),
    ...(o.width ? { width: String(o.width) } : {}),
  });
  const ws = new WebSocket(`${base}/stream/screen?${q.toString()}`);
  ws.binaryType = "arraybuffer";
  const ctx = o.canvas.getContext("2d", { alpha: false, desynchronized: true });
  let decoder: VideoDecoder | null = null;
  let codec: string | null = null;
  let waitForKey = true;
  let frameIndex = 0;
  let closed = false;
  let gotConfig = false;
  let pendingPaint: VideoFrame | null = null;

  const paint = () => {
    const frame = pendingPaint;
    pendingPaint = null;
    if (!frame) return;
    if (ctx && !closed) {
      if (o.canvas.width !== frame.displayWidth) o.canvas.width = frame.displayWidth;
      if (o.canvas.height !== frame.displayHeight) o.canvas.height = frame.displayHeight;
      ctx.drawImage(frame, 0, 0);
      o.onFrame();
    }
    frame.close();
  };

  const makeDecoder = (c: string) => {
    decoder?.close();
    decoder = new VideoDecoder({
      output: (frame) => {
        // Only the newest frame matters; paint once per animation frame.
        if (pendingPaint) pendingPaint.close();
        else requestAnimationFrame(paint);
        pendingPaint = frame;
      },
      error: () => {
        // Corrupt/unsupported data: start over at the next keyframe.
        decoder = null;
        waitForKey = true;
      },
    });
    decoder.configure({
      codec: c,
      optimizeForLatency: true,
      hardwareAcceleration: "no-preference",
    });
  };

  ws.onmessage = (m) => {
    if (closed) return;
    if (typeof m.data === "string") {
      try {
        const msg = JSON.parse(m.data) as VideoConfig & { type: string };
        if (msg.type === "config") {
          gotConfig = true;
          o.onConfig(msg);
        }
      } catch {
        // ignore
      }
      return;
    }
    const bytes = new Uint8Array(m.data as ArrayBuffer);
    const key = (bytes[0]! & 1) === 1;
    const au = bytes.subarray(1);
    if (key) {
      const c = codecFromKeyframe(au) ?? codec ?? "avc1.640028";
      if (!decoder || c !== codec || decoder.state === "closed") {
        codec = c;
        makeDecoder(c);
      }
      waitForKey = false;
    }
    if (waitForKey || !decoder) return;
    // Decoder falling behind: skip to the next keyframe instead of building latency.
    if (!key && decoder.decodeQueueSize > 2) {
      waitForKey = true;
      return;
    }
    try {
      decoder.decode(
        new EncodedVideoChunk({
          type: key ? "key" : "delta",
          timestamp: Math.round((frameIndex++ * 1e6) / o.fps),
          data: au,
        }),
      );
    } catch {
      waitForKey = true;
    }
  };
  ws.onclose = (e) => {
    if (closed) return;
    // 1006 before any config usually means the gateway refused the upgrade (401/501).
    o.onEnd(gotConfig ? "Stream ended" : `Couldn't open the video stream (${e.code})`, gotConfig);
  };

  return () => {
    closed = true;
    ws.onmessage = null;
    ws.onclose = null;
    ws.close();
    pendingPaint?.close();
    pendingPaint = null;
    if (decoder && decoder.state !== "closed") decoder.close();
  };
}
