import type { ServerInfo } from "@open-bot/contracts";
import { create } from "zustand";

import type { ConnectionSettings } from "../rpc/settings.ts";
import type { GatewayClient } from "../rpc/session.ts";

export type ConnectionStatus =
  /** Resolving settings from Electron / storage. */
  | "loading"
  /** No settings yet: show the Connect screen. */
  | "unconfigured"
  | "connecting"
  | "connected"
  /** Was connected with these settings, socket dropped, retrying with backoff. */
  | "reconnecting"
  /** Never connected with these settings; still retrying in the background. */
  | "failed";

export interface ConnectionState {
  readonly status: ConnectionStatus;
  readonly settings: ConnectionSettings | null;
  readonly error: string | null;
  /** Non-null only while `status === "connected"`. A new object after every reconnect. */
  readonly client: GatewayClient | null;
  readonly serverInfo: ServerInfo | null;
  readonly attempt: number;
  readonly nextRetryAt: number | null;
}

export const useConnection = create<ConnectionState>(() => ({
  status: "loading",
  settings: null,
  error: null,
  client: null,
  serverInfo: null,
  attempt: 0,
  nextRetryAt: null,
}));
