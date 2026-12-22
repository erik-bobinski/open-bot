import * as NodeNet from "node:net";

/**
 * Just enough of the Wayland wire format to talk to a bot desktop's compositor from Node, with
 * no native code: the registry, binding globals, requests, and events dispatched per object.
 * Messages that carry file descriptors aren't supported (Node can't pass them over a socket),
 * so this suits protocols like wlr-virtual-pointer, wlr-output-management and
 * wlr-foreign-toplevel-management.
 */
export const u32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0);
  return b;
};
export const i32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeInt32LE(v | 0);
  return b;
};
export const fixed = (v: number) => i32(Math.round(v * 256));
export const str = (s: string) => {
  const raw = Buffer.from(`${s}\0`);
  return Buffer.concat([u32(raw.length), raw, Buffer.alloc((4 - (raw.length % 4)) % 4)]);
};

/** Reads an event's arguments in order. */
export class Args {
  private at = 0;
  private readonly msg: Buffer;
  constructor(msg: Buffer) {
    this.msg = msg;
  }
  u32(): number {
    const v = this.msg.readUInt32LE(this.at);
    this.at += 4;
    return v;
  }
  i32(): number {
    const v = this.msg.readInt32LE(this.at);
    this.at += 4;
    return v;
  }
  string(): string {
    const len = this.u32();
    const s = len === 0 ? "" : this.msg.subarray(this.at, this.at + len - 1).toString();
    this.at += (len + 3) & ~3;
    return s;
  }
  array(): Buffer {
    const len = this.u32();
    const a = this.msg.subarray(this.at, this.at + len);
    this.at += (len + 3) & ~3;
    return a;
  }
}

export type EventHandler = (op: number, args: Args) => void;

export interface WaylandConnection {
  /** Interface name → { name, version } of each global the compositor offered. */
  readonly globals: ReadonlyMap<string, { readonly name: number; readonly version: number }>;
  readonly newId: () => number;
  readonly send: (obj: number, op: number, parts: ReadonlyArray<Buffer>) => void;
  /** Bind a global (wl_registry.bind) and return its object id, or null if it isn't offered. */
  readonly bind: (iface: string, version: number) => number | null;
  /** Handle events for an object (ours, or one the compositor created with a new_id). */
  readonly on: (obj: number, handler: EventHandler) => void;
  readonly off: (obj: number) => void;
  /** Resolves once the compositor has handled everything sent so far. */
  readonly roundtrip: () => Promise<void>;
  readonly close: () => void;
  readonly closed: () => boolean;
  /** Called once when the connection drops. */
  readonly onClose: (f: () => void) => void;
}

export function connectWayland(socketPath: string, timeoutMs = 5000): Promise<WaylandConnection> {
  return new Promise((resolve, reject) => {
    const sock = NodeNet.createConnection(socketPath);
    let nextId = 2;
    let isClosed = false;
    let ready = false;
    const handlers = new Map<number, EventHandler>();
    const globals = new Map<string, { name: number; version: number }>();
    const closers: Array<() => void> = [];
    let buf = Buffer.alloc(0);

    const send = (obj: number, op: number, parts: ReadonlyArray<Buffer>) => {
      if (isClosed) return;
      const body = Buffer.concat(parts);
      sock.write(Buffer.concat([u32(obj), u32(((8 + body.length) << 16) | op), body]));
    };
    const newId = () => nextId++;
    const markClosed = () => {
      if (isClosed) return;
      isClosed = true;
      for (const f of closers.splice(0)) f();
    };
    const timer = setTimeout(() => fail(new Error("the desktop didn't answer")), timeoutMs);
    const fail = (e: Error) => {
      clearTimeout(timer);
      markClosed();
      sock.destroy();
      reject(e);
    };
    sock.on("error", (e) => (ready ? markClosed() : fail(e)));
    sock.on("close", markClosed);

    const registry = newId();
    handlers.set(registry, (op, args) => {
      if (op !== 0) return; // global_remove is ignored: bot desktops don't hot-unplug
      const name = args.u32();
      const iface = args.string();
      const version = args.u32();
      globals.set(iface, { name, version });
    });
    handlers.set(1, (op, args) => {
      if (op !== 0) return; // delete_id
      const obj = args.u32();
      const code = args.u32();
      const message = args.string();
      const e = new Error(`wayland error on object ${obj} (${code}): ${message}`);
      if (!ready) fail(e);
      else markClosed();
    });

    sock.on("data", (data) => {
      buf = buf.length ? Buffer.concat([buf, data]) : data;
      while (buf.length >= 8) {
        const obj = buf.readUInt32LE(0);
        const word = buf.readUInt32LE(4);
        const size = word >>> 16;
        if (size < 8) return fail(new Error("bad wayland message"));
        if (buf.length < size) break;
        const msg = buf.subarray(8, size);
        buf = buf.subarray(size);
        try {
          handlers.get(obj)?.(word & 0xffff, new Args(msg));
        } catch {
          // a malformed event for one object shouldn't drop the connection
        }
      }
    });

    const roundtrip = () =>
      new Promise<void>((done) => {
        if (isClosed) return done();
        const cb = newId();
        const finish = () => {
          handlers.delete(cb);
          const i = closers.indexOf(finish);
          if (i >= 0) closers.splice(i, 1);
          done();
        };
        handlers.set(cb, finish);
        closers.push(finish);
        send(1, 0, [u32(cb)]); // wl_display.sync
      });

    const conn: WaylandConnection = {
      globals,
      newId,
      send,
      bind: (iface, version) => {
        const g = globals.get(iface);
        if (!g) return null;
        const id = newId();
        send(registry, 0, [u32(g.name), str(iface), u32(Math.min(version, g.version)), u32(id)]);
        return id;
      },
      on: (obj, handler) => void handlers.set(obj, handler),
      off: (obj) => void handlers.delete(obj),
      roundtrip,
      close: () => {
        markClosed();
        sock.end();
      },
      closed: () => isClosed,
      onClose: (f) => (isClosed ? f() : void closers.push(f)),
    };

    send(1, 1, [u32(registry)]); // wl_display.get_registry
    void roundtrip().then(() => {
      if (isClosed) return fail(new Error("the desktop closed the connection"));
      ready = true;
      clearTimeout(timer);
      resolve(conn);
    });
  });
}
