import type { ConnectionSettings } from "./rpc/settings.ts";

/**
 * What the shared client needs from the app it runs in (web/desktop or mobile). Each app calls
 * `configurePlatform` once at startup, before `boot()`.
 */
export interface ClientPlatform {
  /** "desktop" = Electron, "browser" = a tab on the gateway, "mobile" = the phone app. */
  readonly kind: "desktop" | "browser" | "mobile";
  /** Saved connection, or null → Connect screen. */
  readonly loadSettings: () => Promise<ConnectionSettings | null>;
  /** Best-effort prefill for the Connect form. */
  readonly draftSettings: () => ConnectionSettings;
  readonly saveSettings: (settings: ConnectionSettings) => Promise<void>;
  /** Gateway URL baked into the build, if any. */
  readonly defaultUrl: () => Promise<string | null>;
  /** Name shown on the gateway for a pairing request ("Alex's MacBook", "iPhone"). */
  readonly deviceName: () => Promise<string>;
  /** The user is looking at the app right now (focused and visible). */
  readonly isLooking: () => boolean;
  readonly setBadge: (count: number) => void;
  /**
   * `id` names the moment (`<threadId>:<lastVisibleSeq>`): the gateway's remote push for the same
   * moment uses it too, so a phone that gets both shows one.
   */
  readonly notify: (notification: {
    title: string;
    body: string;
    threadId: string;
    id?: string;
  }) => void;
  /** Navigation the shared actions drive. */
  readonly openThread: (threadId: string) => void;
  readonly openHome: () => void;
  readonly currentThreadId: () => string | null;
}

const unconfigured = (): never => {
  throw new Error("configurePlatform() wasn't called before using the client.");
};

let current: ClientPlatform | null = null;

export function configurePlatform(platform: ClientPlatform): void {
  current = platform;
}

export const platform = (): ClientPlatform => current ?? unconfigured();
