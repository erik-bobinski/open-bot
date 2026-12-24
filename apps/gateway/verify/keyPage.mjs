// A page with one big text field that reports every key press and everything typed, as the browser
// on a bot's desktop sees them. What the keyboard checks read back.
import http from "node:http";

const HTML = `<!doctype html><meta charset="utf-8"><title>Keys</title>
<style>html,body{margin:0;height:100%}textarea{box-sizing:border-box;width:100%;height:100%;font:20px monospace}</style>
<textarea autofocus spellcheck="false"></textarea>
<script>
  const field = document.querySelector("textarea");
  const state = { keys: [], clicks: [], value: "", selected: "", focused: false };
  let dirty = true;
  addEventListener("keydown", (e) => {
    state.keys.push({ key: e.key, code: e.code, repeat: e.repeat,
      held: [e.ctrlKey && "ctrl", e.shiftKey && "shift", e.altKey && "alt", e.metaKey && "meta"].filter(Boolean).join("+") });
    if (e.key === "Tab" && !e.shiftKey) field.setRangeText("\\t", field.selectionStart, field.selectionEnd, "end");
    if (e.ctrlKey || e.altKey || /^(Tab|F\\d+)$/.test(e.key)) e.preventDefault();
    dirty = true;
  }, true);
  addEventListener("click", (e) => { state.clicks.push(e.ctrlKey ? "ctrl" : ""); dirty = true; });
  for (const change of ["focus", "blur"]) addEventListener(change, () => (dirty = true));
  addEventListener("input", () => (dirty = true));
  addEventListener("selectionchange", () => (dirty = true));
  (async () => {
    for (;;) {
      if (dirty) {
        dirty = false;
        state.value = field.value;
        state.focused = document.hasFocus();
        state.selected = field.value.slice(field.selectionStart, field.selectionEnd);
        await fetch(location.pathname, { method: "POST", body: JSON.stringify(state) }).catch(() => {});
      } else await new Promise((done) => setTimeout(done, 10));
    }
  })();
</script>`;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export async function keyPages() {
  const states = new Map();
  const server = http.createServer((req, res) => {
    if (req.method === "POST") {
      let body = "";
      req.on("data", (part) => (body += part));
      req.on("end", () => {
        states.set(req.url, JSON.parse(body));
        res.end();
      });
      return;
    }
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(req.url === "/favicon.ico" ? "" : HTML);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    close: () => {
      server.closeAllConnections();
      server.close();
    },
    /** A page of its own, by name: its address, and what it has seen so far. */
    page: (name) => {
      const seen = () => states.get(`/${name}`);
      return {
        address: `127.0.0.1:${server.address().port}/${name}`,
        seen,
        /** Waits until the page has seen something `done` accepts; gives back the last it saw. */
        until: async (done, ms = 5000) => {
          for (const end = Date.now() + ms; Date.now() < end; await sleep(20))
            if (seen() && done(seen())) break;
          return seen();
        },
      };
    },
  };
}
