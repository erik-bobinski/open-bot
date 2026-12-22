import * as NodeNet from "node:net";

/**
 * Just enough of the Wayland wire format to talk to a bot desktop's compositor from Node: the
 * registry, binding globals, requests, and events dispatched per object. A request can carry a
 * file (`sendFile`, which a keyboard's layout needs); files the compositor sends aren't read.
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
  /** `send` for a request that hands over an open file, in the place its fd argument has. */
  readonly sendFile: (
    obj: number,
    op: number,
    parts: ReadonlyArray<Buffer>,
    fd: number,
  ) => Promise<void>;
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

/**
 * sendmsg(2) with one file descriptor attached (SCM_RIGHTS). Node's sockets can't do that, so this
 * one call goes to libc. Loaded when first needed: only bot desktops use it.
 */
type SendWithFd = (socket: number, data: Buffer, fd: number) => void;
let sendWithFd: Promise<SendWithFd> | null = null;
const loadSendWithFd = async (): Promise<SendWithFd> => {
  const { default: koffi } = await import("koffi");
  const iovec = koffi.struct("open_bot_iovec", { base: "void *", length: "size_t" });
  const header = koffi.struct("open_bot_msghdr", {
    name: "void *",
    nameLength: "uint32_t",
    data: koffi.pointer(iovec),
    dataLength: "size_t",
    control: "void *",
    controlLength: "size_t",
    flags: "int",
  });
  const sendmsg = koffi
    .load(null)
    .func("sendmsg", "intptr_t", ["int", koffi.pointer(header), "int"]);
  const SOL_SOCKET = 1;
  const SCM_RIGHTS = 1;
  const MSG_NOSIGNAL = 0x4000;
  return (socket, data, fd) => {
    const control = Buffer.alloc(24); // a cmsghdr (16 bytes) and an int, padded to 8
    control.writeBigUInt64LE(20n, 0);
    control.writeInt32LE(SOL_SOCKET, 8);
    control.writeInt32LE(SCM_RIGHTS, 12);
    control.writeInt32LE(fd, 16);
    const sent = sendmsg(
      socket,
      {
        name: null,
        nameLength: 0,
        data: [{ base: data, length: data.length }],
        dataLength: 1,
        control,
        controlLength: control.length,
        flags: 0,
      },
      MSG_NOSIGNAL,
    );
    if (sent !== data.length) throw new Error(`the desktop didn't take a file (${koffi.errno()})`);
  };
};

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

    const message = (obj: number, op: number, parts: ReadonlyArray<Buffer>) => {
      const body = Buffer.concat(parts);
      return Buffer.concat([u32(obj), u32(((8 + body.length) << 16) | op), body]);
    };
    const send = (obj: number, op: number, parts: ReadonlyArray<Buffer>) => {
      if (!isClosed) sock.write(message(obj, op, parts));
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
      sendFile: async (obj, op, parts, fd) => {
        const withFd = await (sendWithFd ??= loadSendWithFd());
        // Everything Node still has queued goes first: this write goes around it.
        while (!isClosed && sock.writableLength > 0) await roundtrip();
        const handle = (sock as unknown as { _handle: { fd: number } | null })._handle;
        if (isClosed || !handle) throw new Error("the desktop closed the connection");
        withFd(handle.fd, message(obj, op, parts), fd);
      },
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
