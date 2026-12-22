import { PAGE_BRIDGE } from "./WebFrame.tsx";
import { XTERM_CSS, XTERM_FIT_JS, XTERM_JS } from "./xterm/assets.generated.ts";

/**
 * One xterm.js terminal as a self-contained page (assets inlined: no CDN, no gateway route).
 * Same look as web's TerminalPane; fitted to the WebView, refitted on every resize (rotation,
 * keyboard). The PTY itself is driven by the app (terminals.ts) over the bridge.
 *
 * Host → page: write {data}, key {name}, ctrl {on}, paste {text}, focus, blur, getText.
 * Page → host: ready {cols, rows}, data {data}, resize {cols, rows}, ctrl {on}, text {text, selection}.
 */
const SCRIPT = `
var term = new Terminal({
  fontFamily: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
  fontSize: 12,
  lineHeight: 1.15,
  cursorBlink: true,
  scrollback: 5000,
  allowProposedApi: false,
  theme: {
    background: "#0e0e0e",
    foreground: "#e8e8e8",
    cursor: "#f2f2f2",
    cursorAccent: "#0e0e0e",
    selectionBackground: "rgba(255,255,255,0.22)",
  },
});
var fit = new FitAddon.FitAddon();
term.loadAddon(fit);
var host = document.getElementById("t");
term.open(host);
function refit() {
  if (host.offsetWidth > 0 && host.offsetHeight > 0) try { fit.fit(); } catch (e) {}
}
refit();

// Sticky Ctrl from the accessory row: the next key becomes a control character.
var ctrl = false;
function setCtrl(on) { if (ctrl !== on) { ctrl = on; post({ t: "ctrl", on: on }); } }
function send(data) {
  if (ctrl && data.length === 1) {
    var c = data.toUpperCase().charCodeAt(0);
    if (c >= 64 && c <= 95) data = String.fromCharCode(c - 64);
    else if (data === " ") data = "\\x00";
    else if (data === "?") data = "\\x7f";
    setCtrl(false);
  }
  post({ t: "data", data: data });
}
term.onData(send);
term.onResize(function (s) { post({ t: "resize", cols: s.cols, rows: s.rows }); });
new ResizeObserver(refit).observe(host);

var KEYS = {
  Escape: "\\x1b", Tab: "\\t", Enter: "\\r", Backspace: "\\x7f",
  Home: "\\x1b[H", End: "\\x1b[F", PageUp: "\\x1b[5~", PageDown: "\\x1b[6~", Delete: "\\x1b[3~",
};
var ARROWS = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D" };
function key(name) {
  var seq;
  if (ARROWS[name]) {
    // Respect application cursor mode (vim, less, readline in some setups).
    var app = term.modes && term.modes.applicationCursorKeysMode;
    seq = (app ? "\\x1bO" : "\\x1b[") + ARROWS[name];
    if (ctrl) { seq = "\\x1b[1;5" + ARROWS[name]; setCtrl(false); }
  } else seq = KEYS[name];
  if (seq) post({ t: "data", data: seq });
}

function bufferText() {
  var b = term.buffer.active, lines = [];
  for (var i = 0; i < b.length; i++) {
    var line = b.getLine(i);
    if (line) lines.push(line.translateToString(true));
  }
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join("\\n");
}

onHost(function (m) {
  switch (m.t) {
    case "write": term.write(m.data); break;
    case "key": key(m.name); break;
    case "character": send(m.ch); break;
    case "ctrl": setCtrl(!!m.on); break;
    case "paste": term.paste(m.text); break;
    case "focus": term.focus(); break;
    case "blur": term.blur(); break;
    case "getText": post({ t: "text", text: bufferText(), selection: term.getSelection() }); break;
  }
});

window.__eb = { term: term };
post({ t: "ready", cols: term.cols, rows: term.rows });
`;

export const TERMINAL_PAGE = `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>${XTERM_CSS}
html,body{margin:0;height:100%;background:#0e0e0e;overflow:hidden;overscroll-behavior:none}
body{-webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%}
#t{position:absolute;inset:6px 4px 4px 8px}
.xterm .xterm-helper-textarea{caret-color:transparent}
</style></head>
<body><div id="t"></div>
<script>${XTERM_JS}</script>
<script>${XTERM_FIT_JS}</script>
<script>${PAGE_BRIDGE}${SCRIPT}</script></body></html>`;
