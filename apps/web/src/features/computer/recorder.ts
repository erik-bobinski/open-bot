/**
 * Records the computer view: copies whatever the screen element shows
 * (the decoded-video canvas, or the snapshot <img>) onto a canvas, and records that canvas with
 * MediaRecorder. Nothing leaves the browser; the result is a WebM you can download.
 */
export interface Recording {
  readonly stop: () => Promise<Blob | null>;
  readonly startedAt: number;
}

const MIME = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];

export const recordingSupported = (): boolean =>
  typeof MediaRecorder !== "undefined" &&
  typeof HTMLCanvasElement.prototype.captureStream === "function";

export function startRecording(
  findSource: () => HTMLCanvasElement | HTMLImageElement | null,
): Recording {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Recording isn't supported here.");
  let frame = 0;
  const paint = () => {
    const source = findSource();
    if (source) {
      const w = source instanceof HTMLCanvasElement ? source.width : source.naturalWidth;
      const h = source instanceof HTMLCanvasElement ? source.height : source.naturalHeight;
      if (w && h) {
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(source, 0, 0, w, h);
      }
    }
    frame = requestAnimationFrame(paint);
  };
  paint();
  const stream = canvas.captureStream(30);
  const mimeType = MIME.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
  const recorder = new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: 6_000_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  recorder.start(1000);
  return {
    startedAt: Date.now(),
    stop: () =>
      new Promise((resolve) => {
        cancelAnimationFrame(frame);
        recorder.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          resolve(chunks.length ? new Blob(chunks, { type: mimeType || "video/webm" }) : null);
        };
        if (recorder.state === "inactive") recorder.onstop(new Event("stop"));
        else recorder.stop();
      }),
  };
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
