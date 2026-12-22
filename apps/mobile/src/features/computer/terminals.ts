import { call, runStream } from "@open-bot/client/rpc/gateway";
import type { GatewayClient } from "@open-bot/client/rpc/session";
import { useConnection } from "@open-bot/client/state/connection";
import { create } from "zustand";

/**
 * Shells on the gateway host (web's TerminalPane logic), kept outside React so they outlive the
 * Computer screen: close it and reopen it and your shells — and their scrollback — are still
 * there, like web's computer view that stays mounted after the first open.
 *
 * A PTY lives exactly as long as its `terminal.start` stream. A new connection means the old
 * socket (and PTY) died, so every started shell gets a fresh one.
 */
export interface TermTab {
  readonly id: number;
  readonly title: string;
  readonly running: boolean;
  /** Exit code once the shell has ended (-1: failed to start / stream error). */
  readonly exited: number | null;
}

export const useTerminals = create<{
  readonly tabs: ReadonlyArray<TermTab>;
  readonly active: number | null;
}>(() => ({ tabs: [], active: null }));

/** Output kept per shell so a reopened view can replay it. */
const MAX_SCROLLBACK_CHARS = 256 * 1024;

interface Session {
  readonly id: number;
  buffer: string;
  sink: ((data: string) => void) | null;
  terminalId: string | null;
  pending: string;
  inflight: boolean;
  cancel: (() => void) | null;
  cols: number;
  rows: number;
  started: boolean;
}

const sessions = new Map<number, Session>();
let nextId = 1;

const dim = (text: string) => `\r\n\x1b[2m${text}\x1b[0m\r\n`;

function patch(id: number, change: Partial<TermTab>): void {
  useTerminals.setState((s) => ({
    tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...change } : t)),
  }));
}

function emit(s: Session, data: string): void {
  s.buffer += data;
  if (s.buffer.length > MAX_SCROLLBACK_CHARS) s.buffer = s.buffer.slice(-MAX_SCROLLBACK_CHARS);
  s.sink?.(data);
}

// Ordered, coalesced writes: one in flight, the rest batched.
function pump(s: Session): void {
  const id = s.terminalId;
  if (s.inflight || !s.pending || !id) return;
  const data = s.pending;
  s.pending = "";
  s.inflight = true;
  call((c) => c["terminal.write"]({ terminalId: id, data }))
    .catch(() => {})
    .finally(() => {
      s.inflight = false;
      pump(s);
    });
}

function stop(s: Session): void {
  s.cancel?.();
  s.cancel = null;
  s.terminalId = null;
}

function start(s: Session, client: GatewayClient, note: string | null): void {
  stop(s);
  if (note) emit(s, dim(note));
  s.started = true;
  s.pending = "";
  patch(s.id, { exited: null });
  s.cancel = runStream(client["terminal.start"]({ cols: s.cols, rows: s.rows, cwd: null }), {
    onItem: (event) => {
      switch (event._tag) {
        case "Started": {
          s.terminalId = event.terminalId;
          patch(s.id, {
            running: true,
            title: event.shell.split("/").pop() || event.shell,
          });
          // Catch up with any resize that happened while starting.
          const terminalId = event.terminalId;
          void call((c) => c["terminal.resize"]({ terminalId, cols: s.cols, rows: s.rows })).catch(
            () => {},
          );
          pump(s);
          break;
        }
        case "Output":
          emit(s, event.data);
          break;
        case "Exited":
          s.terminalId = null;
          emit(s, dim(`[process exited with code ${event.exitCode}]`));
          patch(s.id, { running: false, exited: event.exitCode });
          break;
      }
    },
    onError: (message) => {
      s.terminalId = null;
      emit(s, `\r\n\x1b[31m[${message}]\x1b[0m\r\n`);
      patch(s.id, { running: false, exited: -1 });
    },
  });
}

let watching = false;
function watchConnection(): void {
  if (watching) return;
  watching = true;
  useConnection.subscribe((state, prev) => {
    if (state.client === prev.client) return;
    for (const s of sessions.values()) {
      if (!s.started) {
        // Attached while offline: start now.
        if (state.client && s.sink) start(s, state.client, null);
        continue;
      }
      stop(s);
      patch(s.id, { running: false });
      if (state.client) start(s, state.client, "[reconnected — new shell]");
    }
  });
}

/** Opens a new shell tab (the PTY starts once its view reports a size). */
export function addTerminal(): number {
  watchConnection();
  const id = nextId++;
  sessions.set(id, {
    id,
    buffer: "",
    sink: null,
    terminalId: null,
    pending: "",
    inflight: false,
    cancel: null,
    cols: 80,
    rows: 24,
    started: false,
  });
  useTerminals.setState((s) => ({
    tabs: [...s.tabs, { id, title: "shell", running: false, exited: null }],
    active: id,
  }));
  return id;
}

export function selectTerminal(id: number): void {
  useTerminals.setState({ active: id });
}

/** Stops the shell and removes its tab. */
export function closeTerminal(id: number): void {
  const s = sessions.get(id);
  if (s) stop(s);
  sessions.delete(id);
  useTerminals.setState((st) => {
    const tabs = st.tabs.filter((t) => t.id !== id);
    return { tabs, active: st.active === id ? (tabs.at(-1)?.id ?? null) : st.active };
  });
}

export function restartTerminal(id: number): void {
  const s = sessions.get(id);
  const client = useConnection.getState().client;
  if (s && client) start(s, client, "[new shell]");
}

/**
 * Connects a terminal view: replays the scrollback into `sink`, then streams new output to it.
 * Starts the shell on first attach, at the view's size. Returns the detach function.
 */
export function attachTerminal(
  id: number,
  size: { cols: number; rows: number },
  sink: (data: string) => void,
): () => void {
  const s = sessions.get(id);
  if (!s) return () => {};
  s.sink = sink;
  if (s.buffer) sink(s.buffer);
  resizeTerminal(id, size.cols, size.rows);
  const client = useConnection.getState().client;
  if (!s.started && client) start(s, client, null);
  return () => {
    if (s.sink === sink) s.sink = null;
  };
}

export function writeTerminal(id: number, data: string): void {
  const s = sessions.get(id);
  if (!s) return;
  s.pending += data;
  pump(s);
}

export function resizeTerminal(id: number, cols: number, rows: number): void {
  const s = sessions.get(id);
  if (!s || (s.cols === cols && s.rows === rows)) return;
  s.cols = cols;
  s.rows = rows;
  const terminalId = s.terminalId;
  if (terminalId)
    void call((c) => c["terminal.resize"]({ terminalId, cols, rows })).catch(() => {});
}
