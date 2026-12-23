import * as Effect from "effect/Effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useConnection } from "../state/connection.ts";
import { call, connect, disconnect, retryNow } from "./gateway.ts";
import type { ProbeResult } from "./probe.ts";
import { type GatewayClient, SessionError } from "./session.ts";

/** What the gateway does with the next connection: opens it until `drop`, or not at all. */
let up = true;
let drop = () => {};
let answer: ProbeResult = { kind: "unreachable" };

vi.mock("./probe.ts", () => ({ probeAuth: async () => answer }));
vi.mock("./session.ts", async (original) => ({
  ...(await original<typeof import("./session.ts")>()),
  runSession: (_url: string, onConnected: (client: unknown, info: unknown) => void) =>
    Effect.callback<never, SessionError>((resume) => {
      if (!up) return resume(Effect.fail(new SessionError("Could not open", false)));
      onConnected({}, {});
      drop = () => resume(Effect.fail(new SessionError("Dropped", true)));
    }),
}));

const settings = { url: "https://home.example", token: "t" };
const status = () => useConnection.getState().status;
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe("the connection", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    up = true;
    answer = { kind: "unreachable" };
    connect(settings);
    await wait();
    expect(status()).toBe("connected");
    up = false;
    drop();
    await wait();
    expect(status()).toBe("reconnecting");
  });
  afterEach(() => {
    disconnect();
    vi.useRealTimers();
  });

  it("stays in the app when a retry by hand finds the gateway still away", async () => {
    retryNow();
    await wait();
    expect(status()).toBe("reconnecting");
    up = true;
    retryNow();
    await wait();
    expect(status()).toBe("connected");
  });

  it("goes back to the Connect screen once the gateway turns this device away", async () => {
    await wait(5_000);
    expect(status()).toBe("reconnecting");
    answer = { kind: "unauthorized" };
    await wait(60_000);
    expect(status()).toBe("failed");
  });

  it("says so when it drops before an answer comes", async () => {
    useConnection.setState({ client: {} as GatewayClient });
    await expect(call(() => Effect.interrupt)).rejects.toThrow(/^The connection dropped/);
  });
});
