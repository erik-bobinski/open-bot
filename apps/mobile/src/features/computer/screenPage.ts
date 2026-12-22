import { PAGE_BRIDGE } from "./WebFrame.tsx";

/**
 * The live screen, as a self-contained page for the WebView. It ports web's videoStream.ts:
 * H.264 access units from the gateway's `/stream/screen` WebSocket, decoded with WebCodecs and
 * painted onto a canvas, newest frame only (one paint per animation frame, skip to the next
 * keyframe when the decoder falls behind). The JPEG fallback's frames are drawn on the same canvas.
 *
 * Watching: fit to the stage, pinch to zoom (1–6×), drag to pan, double-tap to zoom in / back.
 * In control: the view freezes and touches go to the app (with the picture's rect) to be mapped to
 * mouse input by touchInput.ts.
 *
 * Host → page: start {ws, token, display, fps, kbps, width}, stop, jpeg {src, display, width,
 * height}, mode {control}, stale {on}, fit.
 * Page → host: ready {video}, config {...}, frame, end {reason, retryable, fatal}, touch {...},
 * zoom {zoomed}.
 */
const SCRIPT = `
var stage = document.getElementById("stage");
var canvas = document.getElementById("c");
var ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
var PAD = 8;
var control = false;
var surface = null; // { display, width, height } in remote logical pixels
var view = { z: 1, x: 0, y: 0 }; // zoom and top-left of the picture in stage px
var stats = { frames: 0, width: 0, height: 0, mode: "none", decodeErrors: 0 };
window.__eb = stats;

// ── layout ──
function base() {
  var W = stage.clientWidth, H = stage.clientHeight;
  if (!canvas.width || !canvas.height) return 1;
  return Math.max(0.01, Math.min((W - 2 * PAD) / canvas.width, (H - 2 * PAD) / canvas.height));
}
function clampView() {
  var W = stage.clientWidth, H = stage.clientHeight, s = base() * view.z;
  var w = canvas.width * s, h = canvas.height * s;
  view.x = w <= W - 2 * PAD ? (W - w) / 2 : Math.min(PAD, Math.max(W - w - PAD, view.x));
  view.y = h <= H - 2 * PAD ? (H - h) / 2 : Math.min(PAD, Math.max(H - h - PAD, view.y));
}
function layout() {
  clampView();
  var s = base() * view.z;
  canvas.style.width = canvas.width * s + "px";
  canvas.style.height = canvas.height * s + "px";
  canvas.style.transform = "translate(" + view.x + "px," + view.y + "px)";
}
function zoomAt(z, px, py) {
  var s0 = base() * view.z;
  var u = (px - view.x) / s0, v = (py - view.y) / s0;
  view.z = Math.min(6, Math.max(1, z));
  var s1 = base() * view.z;
  view.x = px - u * s1;
  view.y = py - v * s1;
  layout();
  post({ t: "zoom", zoomed: view.z > 1.01 });
}
window.addEventListener("resize", function () { layout(); });

var lastFramePost = 0;
function resize(w, h) {
  if (canvas.width === w && canvas.height === h) return false;
  canvas.width = w; canvas.height = h;
  return true;
}
function painted(resized) {
  stats.frames++; stats.width = canvas.width; stats.height = canvas.height;
  if (resized || stats.frames === 1) { canvas.classList.add("on"); layout(); }
  var now = Date.now();
  if (stats.frames === 1 || now - lastFramePost > 500) { lastFramePost = now; post({ t: "frame", mode: stats.mode }); }
}

/** Harness/diagnostics: how many sampled pixels are not black (never reads the picture out). */
window.__ebNonBlank = function () {
  if (!canvas.width) return 0;
  var n = 0, data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  var stepX = Math.max(1, Math.floor(canvas.width / 24)), stepY = Math.max(1, Math.floor(canvas.height / 24));
  for (var y = 0; y < canvas.height; y += stepY)
    for (var x = 0; x < canvas.width; x += stepX) {
      var i = (y * canvas.width + x) * 4;
      if (data[i] + data[i + 1] + data[i + 2] > 24) n++;
    }
  return n;
};

// ── video (WebCodecs) ──
var video = null;
function codecFromKeyframe(au) {
  for (var i = 0; i + 7 < au.length; i++) {
    if (au[i] === 0 && au[i + 1] === 0 && au[i + 2] === 1 && (au[i + 3] & 0x1f) === 7) {
      var hex = function (n) { return n.toString(16).padStart(2, "0"); };
      return "avc1." + hex(au[i + 4]) + hex(au[i + 5]) + hex(au[i + 6]);
    }
  }
  return null;
}
function stopVideo() {
  if (!video) return;
  var v = video;
  video = null;
  v.closed = true;
  v.ws.onmessage = null; v.ws.onclose = null;
  try { v.ws.close(); } catch (e) {}
  if (v.pending) { v.pending.close(); v.pending = null; }
  if (v.decoder && v.decoder.state !== "closed") try { v.decoder.close(); } catch (e) {}
}
function startVideo(o) {
  stopVideo();
  stats.mode = "video";
  var q = "token=" + encodeURIComponent(o.token) + "&fps=" + o.fps + "&kbps=" + o.kbps +
    (o.display ? "&display=" + encodeURIComponent(o.display) : "") + (o.width ? "&width=" + o.width : "") +
    (o.desktop ? "&desktop=" + encodeURIComponent(o.desktop) : "");
  var ws = new WebSocket(o.ws + "/stream/screen?" + q);
  ws.binaryType = "arraybuffer";
  var v = { ws: ws, decoder: null, codec: null, waitForKey: true, index: 0, closed: false, gotConfig: false, pending: null, decoded: 0, errors: 0 };
  video = v;
  var end = function (reason, retryable, fatal) {
    if (v.closed) return;
    stopVideo();
    post({ t: "end", reason: reason, retryable: retryable, fatal: !!fatal });
  };
  var paint = function () {
    var frame = v.pending;
    v.pending = null;
    if (!frame) return;
    if (!v.closed) {
      var resized = resize(frame.displayWidth, frame.displayHeight);
      ctx.drawImage(frame, 0, 0);
      painted(resized);
    }
    frame.close();
  };
  var makeDecoder = function (c) {
    if (v.decoder && v.decoder.state !== "closed") try { v.decoder.close(); } catch (e) {}
    var config = { codec: c, optimizeForLatency: true, hardwareAcceleration: "no-preference" };
    v.decoder = new VideoDecoder({
      output: function (frame) {
        if (v.closed) { frame.close(); return; }
        v.decoded++;
        // Only the newest frame matters; paint once per animation frame.
        if (v.pending) v.pending.close(); else requestAnimationFrame(paint);
        v.pending = frame;
      },
      error: function () {
        // Corrupt/unsupported data: start over at the next keyframe; give up if it never decodes.
        v.decoder = null; v.waitForKey = true; v.errors++; stats.decodeErrors++;
        if (v.decoded === 0 && v.errors >= 3) end("This device can't decode the video", false, true);
      },
    });
    v.decoder.configure(config);
    if (VideoDecoder.isConfigSupported)
      VideoDecoder.isConfigSupported(config).then(function (r) {
        if (v.codec === c && !r.supported) end("This device can't decode " + c, false, true);
      }, function () {});
  };
  ws.onmessage = function (m) {
    if (v.closed) return;
    if (typeof m.data === "string") {
      try {
        var msg = JSON.parse(m.data);
        if (msg.type === "config") {
          v.gotConfig = true;
          surface = { display: msg.display, width: msg.displayWidth, height: msg.displayHeight };
          post({ t: "config", display: msg.display, width: msg.width, height: msg.height,
            displayWidth: msg.displayWidth, displayHeight: msg.displayHeight, fps: msg.fps, encoder: msg.encoder });
        }
      } catch (e) {}
      return;
    }
    var bytes = new Uint8Array(m.data);
    var key = (bytes[0] & 1) === 1;
    var au = bytes.subarray(1);
    if (key) {
      var c = codecFromKeyframe(au) || v.codec || "avc1.640028";
      if (!v.decoder || c !== v.codec || v.decoder.state === "closed") { v.codec = c; makeDecoder(c); }
      v.waitForKey = false;
    }
    if (v.waitForKey || !v.decoder) return;
    // Decoder falling behind: skip to the next keyframe instead of building latency.
    if (!key && v.decoder.decodeQueueSize > 2) { v.waitForKey = true; return; }
    try {
      v.decoder.decode(new EncodedVideoChunk({
        type: key ? "key" : "delta",
        timestamp: Math.round((v.index++ * 1e6) / o.fps),
        data: au,
      }));
    } catch (e) { v.waitForKey = true; }
  };
  ws.onclose = function (e) {
    // 1006 before any config usually means the gateway refused the upgrade (401/501).
    end(v.gotConfig ? "Stream ended" : "Couldn't open the video stream (" + e.code + ")", v.gotConfig, false);
  };
}

// ── JPEG fallback: newest frame wins ──
var jpegLoading = false, jpegNext = null;
function showJpeg(m) {
  if (jpegLoading) { jpegNext = m; return; }
  jpegLoading = true;
  stats.mode = "jpeg";
  var img = new Image();
  img.onload = function () {
    var resized = resize(img.naturalWidth, img.naturalHeight);
    ctx.drawImage(img, 0, 0);
    surface = { display: m.display, width: m.width, height: m.height };
    painted(resized);
    done();
  };
  img.onerror = done;
  function done() {
    jpegLoading = false;
    if (jpegNext) { var n = jpegNext; jpegNext = null; showJpeg(n); }
  }
  img.src = m.src;
}

// ── touch ──
var pendingMove = null, moveFrame = 0;
function pts(list) {
  var out = [];
  for (var i = 0; i < list.length; i++) out.push({ id: list[i].identifier, x: list[i].clientX, y: list[i].clientY });
  return out;
}
function geometry() {
  var r = canvas.getBoundingClientRect();
  return { rect: { left: r.left, top: r.top, width: r.width, height: r.height }, surface: surface };
}
function flushMove() {
  moveFrame = 0;
  if (pendingMove) { var m = pendingMove; pendingMove = null; post(m); }
}
function sendTouch(type, e) {
  var g = geometry();
  var m = { t: "touch", type: type, touches: pts(e.touches), changed: pts(e.changedTouches), rect: g.rect, surface: g.surface };
  if (type === "move") {
    pendingMove = m;
    if (!moveFrame) moveFrame = requestAnimationFrame(flushMove);
    return;
  }
  if (moveFrame) { cancelAnimationFrame(moveFrame); moveFrame = 0; }
  flushMove();
  post(m);
}

// Watching: pinch / pan / double-tap.
var gesture = null, lastTap = null;
function mid(ts) { return { x: (ts[0].clientX + ts[1].clientX) / 2, y: (ts[0].clientY + ts[1].clientY) / 2 }; }
function span(ts) { return Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY); }
function beginGesture(e) {
  if (e.touches.length >= 2) {
    var m = mid(e.touches);
    gesture = { kind: "pinch", d0: Math.max(1, span(e.touches)), z0: view.z, m0: m, x0: view.x, y0: view.y, moved: true };
  } else if (e.touches.length === 1) {
    var t = e.touches[0];
    gesture = { kind: "pan", p0: { x: t.clientX, y: t.clientY }, x0: view.x, y0: view.y, t0: Date.now(), moved: false };
  } else gesture = null;
}
function watchMove(e) {
  if (!gesture) return;
  if (gesture.kind === "pinch" && e.touches.length >= 2) {
    var s0 = base() * gesture.z0;
    var u = (gesture.m0.x - gesture.x0) / s0, v = (gesture.m0.y - gesture.y0) / s0;
    view.z = Math.min(6, Math.max(1, gesture.z0 * span(e.touches) / gesture.d0));
    var s1 = base() * view.z, m = mid(e.touches);
    view.x = m.x - u * s1; view.y = m.y - v * s1;
    layout();
  } else if (gesture.kind === "pan" && e.touches.length === 1) {
    var t = e.touches[0], dx = t.clientX - gesture.p0.x, dy = t.clientY - gesture.p0.y;
    if (Math.hypot(dx, dy) > 8) gesture.moved = true;
    if (view.z > 1) { view.x = gesture.x0 + dx; view.y = gesture.y0 + dy; layout(); }
  }
}
function watchEnd(e) {
  if (gesture && gesture.kind === "pinch") post({ t: "zoom", zoomed: view.z > 1.01 });
  if (gesture && gesture.kind === "pan" && !gesture.moved && e.touches.length === 0 && Date.now() - gesture.t0 < 300) {
    var t = e.changedTouches[0], now = Date.now();
    if (lastTap && now - lastTap.at < 320 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 30) {
      lastTap = null;
      if (view.z > 1.01) { view.z = 1; layout(); post({ t: "zoom", zoomed: false }); }
      else zoomAt(2.5, t.clientX, t.clientY);
    } else lastTap = { at: now, x: t.clientX, y: t.clientY };
  }
  beginGesture(e); // remaining fingers continue as a new pan / pinch
  if (e.touches.length === 0) gesture = null;
}

stage.addEventListener("touchstart", function (e) {
  e.preventDefault();
  if (control) sendTouch("down", e); else beginGesture(e);
}, { passive: false });
stage.addEventListener("touchmove", function (e) {
  e.preventDefault();
  if (control) sendTouch("move", e); else watchMove(e);
}, { passive: false });
stage.addEventListener("touchend", function (e) {
  e.preventDefault();
  if (control) sendTouch("up", e); else watchEnd(e);
}, { passive: false });
stage.addEventListener("touchcancel", function (e) {
  if (control) sendTouch("cancel", e); else gesture = null;
}, { passive: false });
document.addEventListener("gesturestart", function (e) { e.preventDefault(); });
document.addEventListener("contextmenu", function (e) { e.preventDefault(); });

onHost(function (m) {
  switch (m.t) {
    case "start": startVideo(m); break;
    case "stop": stopVideo(); break;
    case "jpeg": showJpeg(m); break;
    case "mode":
      control = !!m.control; gesture = null;
      canvas.classList.toggle("control", control);
      break;
    case "stale": canvas.classList.toggle("stale", !!m.on); break;
    case "fit": view.z = 1; layout(); post({ t: "zoom", zoomed: false }); break;
  }
});

post({ t: "ready", video: typeof window.VideoDecoder === "function" && typeof window.EncodedVideoChunk === "function" });
`;

export const SCREEN_PAGE = `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<style>
html,body{margin:0;height:100%;background:#0b0b0b;overflow:hidden;overscroll-behavior:none}
body{touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
#stage{position:absolute;inset:0;overflow:hidden}
canvas{position:absolute;left:0;top:0;transform-origin:0 0;border-radius:8px;box-shadow:0 0 0 .5px rgba(255,255,255,.12);visibility:hidden;transition:opacity .2s}
canvas.on{visibility:visible}
canvas.control{box-shadow:0 0 0 2px #9159fe}
canvas.stale{opacity:.7}
</style></head>
<body><div id="stage"><canvas id="c" width="0" height="0"></canvas></div>
<script>${PAGE_BRIDGE}${SCRIPT}</script></body></html>`;
