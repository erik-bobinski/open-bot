import { normalizeUrl, type ConnectionSettings } from "@open-bot/client/rpc/settings";
import { useMuted } from "@open-bot/client/state/attention";
import * as Notifications from "expo-notifications";
import { create } from "zustand";
import { Platform } from "react-native";

/**
 * Remote notifications (iOS): with notifications allowed, the phone hands its APNs token to the
 * gateway under its own paired-device token, so a cron's news reaches it while locked or closed
 * (apps/gateway/src/push.ts). With them off, it takes the token back. Best-effort throughout: a
 * gateway without push set up, or a phone signed in with the owner token, just gets no pushes.
 */
export type PushState =
  /** Not tried yet, or not on iOS. */
  | { readonly kind: "idle" }
  /** Notifications aren't allowed, so nothing is registered. */
  | { readonly kind: "off" }
  | { readonly kind: "on" }
  /** Registered, but the gateway has no APNs key yet. */
  | { readonly kind: "gateway-not-set-up"; readonly detail: string | null }
  | { readonly kind: "error"; readonly detail: string };

export const usePushState = create<{ state: PushState }>(() => ({ state: { kind: "idle" } }));
const setState = (state: PushState) => usePushState.setState({ state });

/** What the gateway last heard from us, so coming back to the app doesn't re-post every time. */
let lastSent: string | null = null;
let inFlight: Promise<void> | null = null;

async function post(
  settings: ConnectionSettings,
  token: string | null,
  muted: ReadonlyArray<string> = [],
): Promise<Response> {
  return fetch(`${normalizeUrl(settings.url)}/api/push/register`, {
    method: "POST",
    // text/plain: same as pairing, no CORS preflight.
    headers: { "content-type": "text/plain", authorization: `Bearer ${settings.token}` },
    body: JSON.stringify({ token, muted }),
    signal: AbortSignal.timeout(10_000),
  });
}

async function sync(settings: ConnectionSettings | null, pushToken?: string): Promise<void> {
  if (Platform.OS !== "ios" || !settings?.url || !settings.token) return;
  let token: string | null = null;
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (permission.granted)
      token = pushToken ?? (await Notifications.getDevicePushTokenAsync()).data;
  } catch (error) {
    // No aps-environment entitlement (a build from before push) or no network to Apple.
    setState({ kind: "error", detail: error instanceof Error ? error.message : String(error) });
    return;
  }
  const muted = useMuted.getState().ids;
  const key = [settings.url, settings.token, token ?? "", ...muted].join("\n");
  if (key === lastSent) return;
  try {
    const response = await post(settings, token, muted);
    const body = (await response.json().catch(() => ({}))) as {
      configured?: boolean;
      detail?: string | null;
      error?: string;
    };
    if (response.status === 404) {
      // A gateway from before push: nothing to register with; don't keep asking this session.
      lastSent = key;
      setState({ kind: "gateway-not-set-up", detail: "This gateway doesn't support push yet." });
      return;
    }
    if (!response.ok) {
      setState({ kind: "error", detail: body.error ?? `HTTP ${response.status}` });
      return;
    }
    lastSent = key;
    setState(
      token === null
        ? { kind: "off" }
        : body.configured
          ? { kind: "on" }
          : { kind: "gateway-not-set-up", detail: body.detail ?? null },
    );
  } catch {
    // Offline: try again next time the app comes to the foreground.
  }
}

/** Register (or unregister) with the gateway. Safe to call often; one request at a time. */
export function syncPush(settings: ConnectionSettings | null, pushToken?: string): Promise<void> {
  const run = (inFlight ?? Promise.resolve()).then(() => sync(settings, pushToken));
  inFlight = run.finally(() => {
    if (inFlight === run) inFlight = null;
  });
  return run;
}

/** Signing out: stop pushes to this phone before its token is forgotten. */
export async function unregisterPush(settings: ConnectionSettings | null): Promise<void> {
  if (Platform.OS !== "ios" || !settings?.url || !settings.token) return;
  try {
    await post(settings, null);
  } catch {
    // The owner can still revoke the device under Settings → Devices.
  }
  lastSent = null;
  setState({ kind: "idle" });
}
