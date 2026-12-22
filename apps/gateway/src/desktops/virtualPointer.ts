import * as NodeNet from "node:net";

/**
 * A pointer for a headless bot desktop. The headless session has no input devices, so apps
 * never get pointer events from the compositor's own cursor; this creates one through the
 * wlr-virtual-pointer protocol, speaking just enough of the Wayland wire format (no native code).
 * Keep it connected: apps start listening only after the device appears, and closing the
 * connection removes it.
 */
const BTN = { left: 0x110, right: 0x111, middle: 0x112 } as const;

const u32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0);
  return b;
};
const i32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeInt32LE(v | 0);
  return b;
};
const fixed = (v: number) => i32(Math.round(v * 256));
const str = (s: string) => {
  const raw = Buffer.from(`${s}\0`);
  return Buffer.concat([u32(raw.length), raw, Buffer.alloc((4 - (raw.length % 4)) % 4)]);
};

export interface VirtualPointer {
  /** Absolute position in the output's pixels. */
  readonly move: (x: number, y: number) => void;
  readonly button: (button: keyof typeof BTN, down: boolean) => void;
  /** Wheel notches; positive scrolls down. */
  readonly wheel: (notches: number) => void;
  readonly close: () => void;
  readonly closed: () => boolean;
}

export function connectVirtualPointer(
  socketPath: string,
  size: { readonly width: number; readonly height: number },
): Promise<VirtualPointer> {
  return new Promise((resolve, reject) => {
    const sock = NodeNet.createConnection(socketPath);
    let nextId = 2;
    let time = 1;
    let isClosed = false;
    const send = (obj: number, op: number, parts: ReadonlyArray<Buffer>) => {
      if (isClosed) return;
      const body = Buffer.concat(parts);
      sock.write(Buffer.concat([u32(obj), u32(((8 + body.length) << 16) | op), body]));
    };
    const registry = nextId++;
    const sync = nextId++;
    const globals = new Map<string, number>();
    let pointer = 0;
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => fail(new Error("the desktop didn't answer")), 5000);
    const fail = (e: Error) => {
      clearTimeout(timer);
      isClosed = true;
      sock.destroy();
      reject(e);
    };
    sock.on("error", (e) => (pointer ? (isClosed = true) : fail(e)));
    sock.on("close", () => (isClosed = true));
    sock.on("data", (data) => {
      buf = Buffer.concat([buf, data]);
      while (buf.length >= 8) {
        const obj = buf.readUInt32LE(0);
        const word = buf.readUInt32LE(4);
        const size = word >>> 16;
        const op = word & 0xffff;
        if (size < 8 || buf.length < size) break;
        const msg = buf.subarray(8, size);
        buf = buf.subarray(size);
        if (obj === registry && op === 0) {
          const len = msg.readUInt32LE(4);
          globals.set(msg.subarray(8, 8 + len - 1).toString(), msg.readUInt32LE(0));
        } else if (obj === 1 && op === 0) {
          fail(new Error("the desktop rejected the virtual pointer"));
        } else if (obj === sync && op === 0 && !pointer) {
          const name = globals.get("zwlr_virtual_pointer_manager_v1");
          if (name === undefined)
            return fail(new Error("the desktop has no virtual pointer support"));
          const manager = nextId++;
          send(registry, 0, [
            u32(name),
            str("zwlr_virtual_pointer_manager_v1"),
            u32(1),
            u32(manager),
          ]);
          pointer = nextId++;
          send(manager, 0, [u32(0), u32(pointer)]);
          clearTimeout(timer);
          // Give apps a moment to pick up the new pointer before the first event.
          setTimeout(() => resolve(api), 300);
        }
      }
    });
    send(1, 1, [u32(registry)]); // wl_display.get_registry
    send(1, 0, [u32(sync)]); // wl_display.sync: done once the globals have arrived

    const frame = () => send(pointer, 4, []);
    const api: VirtualPointer = {
      move: (x, y) => {
        const cx = Math.max(0, Math.min(size.width - 1, Math.round(x)));
        const cy = Math.max(0, Math.min(size.height - 1, Math.round(y)));
        send(pointer, 1, [u32(time++), u32(cx), u32(cy), u32(size.width), u32(size.height)]);
        frame();
      },
      button: (b, down) => {
        send(pointer, 2, [u32(time++), u32(BTN[b]), u32(down ? 1 : 0)]);
        frame();
      },
      wheel: (notches) => {
        const n = Math.round(notches);
        if (!n) return;
        send(pointer, 5, [u32(0)]); // axis_source: wheel
        send(pointer, 7, [u32(time++), u32(0), fixed(15 * n), i32(n)]); // axis_discrete, vertical
        frame();
      },
      close: () => {
        isClosed = true;
        sock.end();
      },
      closed: () => isClosed,
    };
  });
}
