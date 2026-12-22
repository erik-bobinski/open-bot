import { fixed, i32, u32, type WaylandConnection } from "./wayland.ts";

/**
 * A pointer for a headless bot desktop. The headless session has no input devices, so apps
 * never get pointer events from the compositor's own cursor; this creates one through the
 * wlr-virtual-pointer protocol. Keep it: apps start listening only after the device appears, and
 * closing the connection removes it.
 *
 * It shares the desktop's connection with the keyboard, which is what keeps a click after a key (and
 * typing after a click) in that order: two connections are read in whichever order the compositor
 * gets to them.
 */
const BTN = { left: 0x110, right: 0x111, middle: 0x112 } as const;

export interface VirtualPointer {
  /** Absolute position in the output's pixels. */
  readonly move: (x: number, y: number) => void;
  readonly button: (button: keyof typeof BTN, down: boolean) => void;
  /** Wheel notches; positive scrolls down. */
  readonly wheel: (notches: number) => void;
}

export async function addVirtualPointer(
  conn: WaylandConnection,
  size: { readonly width: number; readonly height: number },
): Promise<VirtualPointer> {
  const manager = conn.bind("zwlr_virtual_pointer_manager_v1", 1);
  if (manager === null) throw new Error("the desktop has no virtual pointer support");
  const pointer = conn.newId();
  conn.send(manager, 0, [u32(0), u32(pointer)]); // create_virtual_pointer
  await conn.roundtrip();
  if (conn.closed()) throw new Error("the desktop rejected the virtual pointer");
  // Give apps a moment to pick up the new pointer before the first event.
  await new Promise((done) => setTimeout(done, 300));

  let time = 1;
  const frame = () => conn.send(pointer, 4, []);
  return {
    move: (x, y) => {
      const cx = Math.max(0, Math.min(size.width - 1, Math.round(x)));
      const cy = Math.max(0, Math.min(size.height - 1, Math.round(y)));
      conn.send(pointer, 1, [u32(time++), u32(cx), u32(cy), u32(size.width), u32(size.height)]);
      frame();
    },
    button: (b, down) => {
      conn.send(pointer, 2, [u32(time++), u32(BTN[b]), u32(down ? 1 : 0)]);
      frame();
    },
    wheel: (notches) => {
      const n = Math.round(notches);
      if (!n) return;
      conn.send(pointer, 5, [u32(0)]); // axis_source: wheel
      conn.send(pointer, 7, [u32(time++), u32(0), fixed(15 * n), i32(n)]); // axis_discrete, vertical
      frame();
    },
  };
}
