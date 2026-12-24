import { PROTOCOL_VERSION } from "@open-bot/contracts";

import { normalizeUrl, type ConnectionSettings } from "./settings.ts";

export type ProbeResult =
  | { readonly kind: "ok" }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "protocol"; readonly gatewayVersion: number | null }
  | { readonly kind: "not-gateway"; readonly status: number }
  | { readonly kind: "unreachable" };

/**
 * Browsers can't read a failed WebSocket upgrade's status, so ask the gateway's
 * `GET /api/auth?token=…&v=…` why the connection failed: 200 / 401 / 426.
 */
export async function probeAuth(settings: ConnectionSettings): Promise<ProbeResult> {
  const base = normalizeUrl(settings.url);
  const url = `${base}/api/auth?token=${encodeURIComponent(settings.token)}&v=${PROTOCOL_VERSION}`;
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  } catch {
    return { kind: "unreachable" };
  }
  if (response.status === 200) return { kind: "ok" };
  if (response.status === 401) return { kind: "unauthorized" };
  if (response.status === 426) {
    let gatewayVersion: number | null = null;
    try {
      const body: unknown = await response.json();
      const v = (body as { protocolVersion?: unknown } | null)?.protocolVersion;
      if (typeof v === "number") gatewayVersion = v;
    } catch {
      // body is optional
    }
    return { kind: "protocol", gatewayVersion };
  }
  return { kind: "not-gateway", status: response.status };
}

/** The gateway has moved on without this app: updating it is what helps. */
export const needsUpdate = (result: ProbeResult): boolean =>
  result.kind === "protocol" &&
  result.gatewayVersion !== null &&
  result.gatewayVersion > PROTOCOL_VERSION;

export function explainProbe(result: ProbeResult, url: string): string {
  let host = url;
  try {
    host = new URL(normalizeUrl(url)).host;
  } catch {
    // keep the raw text
  }
  switch (result.kind) {
    case "ok":
      return "The token is right, but the live connection didn't open. Something between this device and the gateway may be blocking WebSockets.";
    case "unauthorized":
      // Usually a device token revoked in Settings → Devices, which pasting can't fix: lead with
      // pairing again, and keep the owner-token route for gateway hosts.
      return "The gateway no longer accepts this access token. This device may have been removed in Settings → Devices. Choose “Request access with a code instead” below and approve the code on a device that's still connected. Or paste the owner token from the gateway host.";
    case "protocol":
      // Say which side is behind, so nobody has to compare version numbers.
      if (needsUpdate(result))
        return "This version of Open Bot is too old for your gateway. Update it to connect.";
      if (result.gatewayVersion !== null && result.gatewayVersion < PROTOCOL_VERSION)
        return `Your gateway at ${host} is too old for this app. Update the gateway (git pull, then restart it) to connect.`;
      return "This app and your gateway don't match. Update both to the latest version.";
    case "not-gateway":
      return `Something answered at ${host} (HTTP ${result.status}), but it doesn't look like an open-bot gateway. Check the URL and port.`;
    case "unreachable":
      return `Couldn't reach ${host}. Check the URL, that the gateway is running, and that this device is on your tailnet.`;
  }
}
