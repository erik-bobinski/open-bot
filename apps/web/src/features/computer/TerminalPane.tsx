import "@xterm/xterm/css/xterm.css";

import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../components/ui.tsx";
import { call, runStream } from "@open-bot/client/rpc/gateway";
import { useClient } from "@open-bot/client/rpc/hooks";

const MONO =
  'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

const dim = (text: string) => `\r\n\x1b[2m${text}\x1b[0m\r\n`;

/**
 * One PTY on the gateway host. The PTY lives exactly as long as the `terminal.start` stream, so
 * interrupting the fiber (unmount, reconnect, restart) kills it.
 */
export function TerminalPane({
  visible,
  onTitle,
  onRunning,
}: {
  visible: boolean;
  onRunning: (running: boolean) => void;
  onTitle: (title: string) => void;
}) {
  const client = useClient();
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const terminalId = useRef<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [exited, setExited] = useState<number | null>(null);
  const onTitleRef = useRef(onTitle);
  onTitleRef.current = onTitle;

  // Ordered, coalesced writes: one in flight, the rest batched.
  const pending = useRef("");
  const inflight = useRef(false);
  const pump = useRef<() => void>(() => {});
  pump.current = () => {
    const id = terminalId.current;
    if (inflight.current || !pending.current || !id) return;
    const data = pending.current;
    pending.current = "";
    inflight.current = true;
    call((c) => c["terminal.write"]({ terminalId: id, data }))
      .catch(() => {})
      .finally(() => {
        inflight.current = false;
        pump.current();
      });
  };

  // Create the xterm instance once.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const t = new Terminal({
      fontFamily: MONO,
      fontSize: 13,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      // The terminal lives in the computer view's dark chrome in both themes.
      theme: {
        background: "#101010",
        foreground: "#e8e8e8",
        cursor: "#f2f2f2",
        cursorAccent: "#101010",
        selectionBackground: "rgba(255,255,255,0.22)",
      },
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(el);
    term.current = t;
    fit.current = f;
    try {
      f.fit();
    } catch {
      // hidden on mount; fitted when shown
    }
    const data = t.onData((d) => {
      pending.current += d;
      pump.current();
    });
    const resize = t.onResize(({ cols, rows }) => {
      const id = terminalId.current;
      if (id)
        void call((c) => c["terminal.resize"]({ terminalId: id, cols, rows })).catch(() => {});
    });
    const observer = new ResizeObserver(() => {
      if (el.offsetWidth > 0 && el.offsetHeight > 0) {
        try {
          f.fit();
        } catch {
          // ignore transient layout states
        }
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      data.dispose();
      resize.dispose();
      t.dispose();
      term.current = null;
      fit.current = null;
    };
  }, []);

  // Start a PTY for every (client, generation). A new client means the old socket — and PTY — died.
  const runningRef = useRef(onRunning);
  runningRef.current = onRunning;
  const started = useRef(false);
  const restarting = useRef(false);
  useEffect(() => {
    const t = term.current;
    if (!client || !t) return;
    if (started.current)
      t.write(dim(restarting.current ? "[new shell]" : "[reconnected — new shell]"));
    started.current = true;
    restarting.current = false;
    setExited(null);
    terminalId.current = null;
    pending.current = "";
    const cancel = runStream(client["terminal.start"]({ cols: t.cols, rows: t.rows, cwd: null }), {
      onItem: (event) => {
        switch (event._tag) {
          case "Started":
            runningRef.current(true);
            terminalId.current = event.terminalId;
            onTitleRef.current(event.shell.split("/").pop() || event.shell);
            // Catch up with any resize that happened while starting.
            void call((c) =>
              c["terminal.resize"]({ terminalId: event.terminalId, cols: t.cols, rows: t.rows }),
            ).catch(() => {});
            pump.current();
            break;
          case "Output":
            t.write(event.data);
            break;
          case "Exited":
            terminalId.current = null;
            t.write(dim(`[process exited with code ${event.exitCode}]`));
            setExited(event.exitCode);
            runningRef.current(false);
            break;
        }
      },
      onError: (message) => {
        terminalId.current = null;
        t.write(`\r\n\x1b[31m[${message}]\x1b[0m\r\n`);
        setExited(-1);
        runningRef.current(false);
      },
    });
    return () => {
      terminalId.current = null;
      cancel();
      runningRef.current(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, generation]);

  useEffect(() => {
    if (!visible) return;
    const id = requestAnimationFrame(() => {
      try {
        fit.current?.fit();
      } catch {
        // ignore
      }
      term.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [visible]);

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-[#101010]">
      <div ref={host} className="term-host min-h-0 flex-1 overflow-hidden" />
      {exited !== null ? (
        <div className="absolute right-3 bottom-3">
          <Button
            size="sm"
            className="bg-white/10 text-white hover:bg-white/20"
            onClick={() => {
              restarting.current = true;
              setGeneration((g) => g + 1);
            }}
          >
            <RotateCcw className="size-3.5 [stroke-width:1.5]" /> Restart shell
          </Button>
        </div>
      ) : null}
    </div>
  );
}
