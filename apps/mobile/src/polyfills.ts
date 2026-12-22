import * as Crypto from "expo-crypto";

/**
 * Web APIs the shared client (and Effect) expect that Hermes doesn't ship.
 * Imported once from index.ts, before anything else from the app.
 */
const g = globalThis as unknown as {
  crypto?: { randomUUID?: () => string; getRandomValues?: <T extends ArrayBufferView>(a: T) => T };
};
g.crypto ??= {};
g.crypto.randomUUID ??= () => Crypto.randomUUID();
g.crypto.getRandomValues ??= <T extends ArrayBufferView>(array: T): T =>
  Crypto.getRandomValues(array as unknown as Uint8Array) as unknown as T;

// `AbortSignal.timeout` (pairing + probe requests).
const Signal = AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal };
Signal.timeout ??= (ms: number) => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error("The request timed out.")), ms);
  return controller.signal;
};
