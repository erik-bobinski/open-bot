import { i32, u32, type WaylandConnection } from "./wayland.ts";

/**
 * Compositor-neutral control of a bot desktop over plain Wayland protocols, so the gateway
 * doesn't need a compositor's own IPC (labwc has none):
 * - the screen size, via wlr-output-management (a headless output starts at 1280×720);
 * - its windows, via wlr-foreign-toplevel-management: titles, app ids and states, plus
 *   activate / close / maximize / minimize. It has no window positions.
 */

/** Sets the desktop's (first) output to `width`×`height` at 0,0. */
export async function setOutputMode(
  conn: WaylandConnection,
  width: number,
  height: number,
): Promise<void> {
  const manager = conn.bind("zwlr_output_manager_v1", 1);
  if (manager === null) throw new Error("the desktop can't change its screen size");
  const heads: number[] = [];
  let serial: number | undefined;
  conn.on(manager, (op, args) => {
    if (op === 0) heads.push(args.u32());
    else if (op === 1) serial = args.u32();
  });
  await conn.roundtrip();
  if (serial === undefined) await conn.roundtrip();
  const head = heads[0];
  if (serial === undefined || head === undefined) throw new Error("the desktop has no screen");

  const config = conn.newId();
  const result = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the screen size change timed out")), 3000);
    conn.on(config, (op) => {
      clearTimeout(timer);
      conn.off(config);
      if (op === 0) resolve();
      else reject(new Error(op === 1 ? "the screen size was refused" : "the screen changed"));
    });
  });
  conn.send(manager, 0, [u32(config), u32(serial)]); // create_configuration
  const configHead = conn.newId();
  conn.send(config, 0, [u32(configHead), u32(head)]); // enable_head
  conn.send(configHead, 1, [i32(width), i32(height), i32(0)]); // set_custom_mode
  conn.send(configHead, 2, [i32(0), i32(0)]); // set_position
  conn.send(config, 2, []); // apply
  try {
    await result;
  } finally {
    conn.send(config, 4, []); // destroy
    conn.send(manager, 1, []); // stop
  }
}

export interface Toplevel {
  /** The handle's object id: stable while this connection lasts. */
  readonly id: number;
  readonly title: string;
  readonly appId: string;
  readonly activated: boolean;
  readonly maximized: boolean;
  readonly minimized: boolean;
  readonly fullscreen: boolean;
}

export interface Toplevels {
  readonly list: () => ReadonlyArray<Toplevel>;
  readonly activate: (id: number) => boolean;
  readonly close: (id: number) => boolean;
  readonly setMaximized: (id: number, on: boolean) => boolean;
  readonly setMinimized: (id: number, on: boolean) => boolean;
}

const STATE = { maximized: 0, minimized: 1, activated: 2, fullscreen: 3 } as const;

/** Keeps a live list of the desktop's windows. */
export async function trackToplevels(conn: WaylandConnection): Promise<Toplevels> {
  const seat = conn.bind("wl_seat", 1);
  const manager = conn.bind("zwlr_foreign_toplevel_manager_v1", 3);
  if (manager === null || seat === null) throw new Error("the desktop can't list its windows");
  const done = new Map<number, Toplevel>();
  conn.on(manager, (op, args) => {
    if (op !== 0) return; // finished
    const id = args.u32();
    let pending: Toplevel = {
      id,
      title: "",
      appId: "",
      activated: false,
      maximized: false,
      minimized: false,
      fullscreen: false,
    };
    conn.on(id, (ev, a) => {
      switch (ev) {
        case 0:
          pending = { ...pending, title: a.string() };
          break;
        case 1:
          pending = { ...pending, appId: a.string() };
          break;
        case 4: {
          const raw = a.array();
          const states = new Set<number>();
          for (let i = 0; i + 4 <= raw.length; i += 4) states.add(raw.readUInt32LE(i));
          pending = {
            ...pending,
            maximized: states.has(STATE.maximized),
            minimized: states.has(STATE.minimized),
            activated: states.has(STATE.activated),
            fullscreen: states.has(STATE.fullscreen),
          };
          break;
        }
        case 5:
          done.set(id, pending);
          break;
        case 6:
          done.delete(id);
          conn.off(id);
          conn.send(id, 7, []); // destroy
          break;
      }
    });
  });
  // Windows already open arrive now.
  await conn.roundtrip();
  await conn.roundtrip();

  const request = (id: number, op: number, parts: ReadonlyArray<Buffer> = []) => {
    if (!done.has(id) || conn.closed()) return false;
    conn.send(id, op, parts);
    return true;
  };
  return {
    list: () => [...done.values()],
    activate: (id) => request(id, 4, [u32(seat)]),
    close: (id) => request(id, 5),
    setMaximized: (id, on) => request(id, on ? 0 : 1),
    setMinimized: (id, on) => request(id, on ? 2 : 3),
  };
}
