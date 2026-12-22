import * as NodeChild from "node:child_process";

import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Queue from "effect/Queue";
import * as Socket from "effect/socket/Socket";

import { Computer } from "./computer.ts";
import { Desktops } from "./desktops/desktops.ts";
import { Pairing } from "./pairing.ts";
import { which } from "./providers/process.ts";

/**
 * `GET /stream/screen?token&display&fps&kbps&width` → WebSocket carrying live H.264.
 *
 * Pipeline: `grim -t ppm` (raw screencopy, ~18ms/frame on a home server — grim's own scaling/JPEG is
 * 5x slower) → one long-lived `ffmpeg` (NVENC low-latency when available, else x264
 * ultrafast/zerolatency) → Annex-B access units → binary frames. Browsers decode with WebCodecs.
 *
 * Wire format: first a text frame `{"type":"config",...}`; then binary frames
 * `[flags:u8][annexb…]` where flags bit0 = keyframe. Stale backlog is dropped up to the next
 * keyframe (GOP = 1s) so a slow client catches up instead of lagging further behind.
 */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Picks the fastest working H.264 encoder once per process. */
let encoderChoice: Promise<"h264_nvenc" | "libx264"> | null = null;
const chooseEncoder = () =>
  (encoderChoice ??= new Promise((resolve) => {
    const ffmpeg = which("ffmpeg");
    if (!ffmpeg) return resolve("libx264");
    const probe = NodeChild.spawn(
      ffmpeg,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=black:s=256x256:d=0.1",
        "-c:v",
        "h264_nvenc",
        "-f",
        "null",
        "-",
      ],
      { stdio: "ignore" },
    );
    probe.on("error", () => resolve("libx264"));
    probe.on("close", (code) => resolve(code === 0 ? "h264_nvenc" : "libx264"));
  }));

const encoderArgs = (encoder: string, fps: number, kbps: number) =>
  encoder === "h264_nvenc"
    ? [
        "-c:v",
        "h264_nvenc",
        "-preset",
        "p1",
        "-tune",
        "ull",
        "-zerolatency",
        "1",
        "-rc",
        "cbr",
        "-b:v",
        `${kbps}k`,
        "-maxrate",
        `${kbps}k`,
        "-bufsize",
        `${Math.round(kbps / 2)}k`,
        "-bf",
        "0",
        "-g",
        String(fps),
        "-forced-idr",
        "1",
        "-profile:v",
        "high",
        "-aud",
        "1",
      ]
    : [
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-tune",
        "zerolatency",
        "-b:v",
        `${kbps}k`,
        "-maxrate",
        `${kbps}k`,
        "-bufsize",
        `${Math.round(kbps / 2)}k`,
        "-bf",
        "0",
        "-g",
        String(fps),
        "-profile:v",
        "high",
        "-x264-params",
        "aud=1:repeat-headers=1",
      ];

/** Splits an Annex-B byte stream into access units on AUD NAL units (type 9). */
export class AccessUnitSplitter {
  private buffer: Buffer = Buffer.alloc(0);
  push(chunk: Buffer, emit: (au: Buffer, keyframe: boolean) => void) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const starts: Array<number> = [];
    const b = this.buffer;
    for (let i = 0; i + 4 < b.length; i++) {
      if (b[i] === 0 && b[i + 1] === 0) {
        const three = b[i + 2] === 1;
        const four = b[i + 2] === 0 && b[i + 3] === 1;
        if (!three && !four) continue;
        const nalStart = i + (three ? 3 : 4);
        if (nalStart < b.length && (b[nalStart]! & 0x1f) === 9) starts.push(i);
        i = nalStart;
      }
    }
    // Every AU but the last is complete.
    for (let k = 0; k + 1 < starts.length; k++) {
      const au = b.subarray(starts[k], starts[k + 1]);
      emit(au, AccessUnitSplitter.isKeyframe(au));
    }
    if (starts.length > 1) this.buffer = Buffer.from(b.subarray(starts[starts.length - 1]));
  }
  static isKeyframe(au: Buffer) {
    for (let i = 0; i + 3 < au.length; i++) {
      if (au[i] === 0 && au[i + 1] === 0 && au[i + 2] === 1) {
        const type = au[i + 3]! & 0x1f;
        if (type === 5 || type === 7) return true;
      }
    }
    return false;
  }
}

export const ScreenStreamRoute = HttpRouter.add(
  "GET",
  "/stream/screen",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const params = new URL(request.url, "http://gateway.local").searchParams;
    const pairing = yield* Pairing;
    if (!(yield* pairing.isAuthorized(params.get("token"))))
      return HttpServerResponse.jsonUnsafe({ error: "unauthorized" }, { status: 401 });
    const grim = which("grim");
    const ffmpeg = which("ffmpeg");
    if (!grim || !ffmpeg)
      return HttpServerResponse.jsonUnsafe(
        { error: "grim and ffmpeg are required for video" },
        { status: 501 },
      );

    // `desktop` = a bot's own desktop (started if needed); otherwise the host's live desktop.
    const desktopId = params.get("desktop");
    const desktops = yield* Desktops;
    const computer = desktopId
      ? yield* desktops.computerFor(desktopId).pipe(Effect.orElseSucceed(() => null))
      : yield* Computer;
    if (!computer)
      return HttpServerResponse.jsonUnsafe(
        { error: "couldn't start the bot's desktop" },
        { status: 503 },
      );
    const info = yield* computer.info;
    const display =
      info.displays.find((d) => d.name === params.get("display")) ??
      info.displays.find((d) => d.focused) ??
      info.displays[0];
    if (!display) return HttpServerResponse.jsonUnsafe({ error: "no display" }, { status: 503 });

    const fps = clamp(Number(params.get("fps")) || 30, 1, 60);
    const kbps = clamp(Number(params.get("kbps")) || 6000, 300, 30000);
    const width = even(clamp(Number(params.get("width")) || display.width, 320, display.width));
    const height = even((width * display.height) / display.width);
    const encoder = yield* Effect.promise(chooseEncoder);
    const env = computer.sessionEnv;

    const socket = yield* Effect.orDie(request.upgrade);
    const writer = yield* socket.writer;
    // Encoded access units flow Node → this queue → the socket writer fiber.
    const units = yield* Queue.unbounded<Uint8Array>();
    const maxBacklog = Math.max(2, Math.round(fps / 4));
    let backlog = 0;
    let waitForKey = false;

    const abort = new AbortController();
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const scale =
          width === display.width ? [] : ["-vf", `scale=${width}:${height}:flags=fast_bilinear`];
        const enc = NodeChild.spawn(
          ffmpeg,
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "image2pipe",
            "-framerate",
            String(fps),
            "-c:v",
            "ppm",
            "-i",
            "-",
            ...scale,
            "-pix_fmt",
            "yuv420p",
            ...encoderArgs(encoder, fps, kbps),
            "-f",
            "h264",
            "-",
          ],
          { stdio: ["pipe", "pipe", "ignore"] },
        );
        const splitter = new AccessUnitSplitter();
        enc.stdout.on("data", (chunk: Buffer) =>
          splitter.push(chunk, (au, key) => {
            if (waitForKey && !key) return;
            if (backlog >= maxBacklog && !key) {
              waitForKey = true; // drop until the next keyframe rather than fall behind
              return;
            }
            waitForKey = false;
            const frame = new Uint8Array(au.length + 1);
            frame[0] = key ? 1 : 0;
            frame.set(au, 1);
            backlog++;
            Queue.offerUnsafe(units, frame);
          }),
        );
        enc.stdin.on("error", () => abort.abort());
        enc.on("close", () => abort.abort());

        // Capture loop: one grim per frame, paced to `fps`, never overlapping.
        void (async () => {
          const interval = 1000 / fps;
          while (!abort.signal.aborted) {
            const started = performance.now();
            const ppm = await new Promise<Buffer | null>((resolve) => {
              const g = NodeChild.spawn(grim, ["-t", "ppm", "-o", display.name, "-"], {
                env,
                stdio: ["ignore", "pipe", "ignore"],
              });
              const parts: Array<Buffer> = [];
              g.stdout.on("data", (d: Buffer) => parts.push(d));
              g.on("error", () => resolve(null));
              g.on("close", (code) => resolve(code === 0 ? Buffer.concat(parts) : null));
            });
            if (abort.signal.aborted) break;
            if (ppm && ppm.length > 0 && !enc.stdin.write(ppm))
              await new Promise((r) => enc.stdin.once("drain", r));
            const wait = interval - (performance.now() - started);
            if (wait > 1) await new Promise((r) => setTimeout(r, wait));
          }
        })();
        return enc;
      }),
      (enc) =>
        Effect.sync(() => {
          abort.abort();
          enc.stdin.destroy();
          enc.kill("SIGKILL");
        }),
    );

    // The Node adapter completes the WebSocket handshake once a reader is attached, so the config
    // goes out from here (racing alongside readLoop), never before it.
    const sendLoop = Effect.gen(function* () {
      yield* writer.write(
        JSON.stringify({
          type: "config",
          display: display.name,
          width,
          height,
          displayWidth: display.width,
          displayHeight: display.height,
          fps,
          encoder,
        }),
      );

      while (true) {
        const unit = yield* Queue.take(units);
        yield* writer.write(unit);
        backlog--;
      }
    });
    // The client never sends anything meaningful; reading just tells us when it goes away.
    const readLoop = Effect.gen(function* () {
      const { pull } = yield* socket.reader;
      while (true) yield* pull;
    });
    // Someone watching keeps a bot's desktop from idling out.
    const release = desktopId ? desktops.watch(desktopId) : () => {};
    yield* Effect.raceFirst(sendLoop, readLoop).pipe(
      Effect.catchIf(Socket.isSocketError, () => Effect.void),
      Effect.ignore,
      Effect.ensuring(Effect.sync(release)),
    );
    return HttpServerResponse.empty();
  }),
);
