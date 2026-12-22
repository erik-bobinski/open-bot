import { useEffect, useState } from "react";

declare const __BUILD_VERSION__: string;
declare const __BUILD_COMMIT__: string;
declare const __BUILD_COMMITTED_AT__: number;

/** The Open Bot version and commit this UI was built from (Settings → About). */
export const UI_BUILD = {
  version: typeof __BUILD_VERSION__ === "string" ? __BUILD_VERSION__ : "",
  commit: typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "",
  committedAt: typeof __BUILD_COMMITTED_AT__ === "number" ? __BUILD_COMMITTED_AT__ : 0,
};

/** The desktop updater's state (apps/desktop/src/main.ts, "updates"). */
export type UpdateState =
  | { readonly status: "unsupported" }
  | { readonly status: "idle"; readonly checkedAt: number | null }
  | { readonly status: "checking" }
  | {
      readonly status: "available";
      readonly version: string;
      /** Older than the installed build: what the track you switched to is on. */
      readonly older?: boolean;
      /** macOS (unsigned builds can't update themselves): opens this download instead. */
      readonly download?: string;
    }
  | { readonly status: "downloading"; readonly version: string; readonly percent: number }
  | { readonly status: "installing"; readonly version: string }
  | { readonly status: "error"; readonly message: string };

/** Stable gets builds that were tried first; nightly every change. */
export type UpdateTrack = "stable" | "nightly";

/** The desktop app's version and update state; both null in a plain browser. */
export function useDesktopApp(): {
  version: string | null;
  update: UpdateState | null;
  /** Which builds it updates to; null when there's nothing to choose (macOS, a browser). */
  track: UpdateTrack | null;
  setTrack: (track: UpdateTrack) => void;
  /** The quick chat shortcut it registered (null: none, or not the desktop app). */
  quickShortcut: string | null;
} {
  const [version, setVersion] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [track, showTrack] = useState<UpdateTrack | null>(null);
  const [quickShortcut, setQuickShortcut] = useState<string | null>(null);
  useEffect(() => {
    const bridge = window.openBot;
    if (!bridge?.getAppInfo) return;
    void bridge.getAppInfo().then((info) => {
      if (!info) return;
      setVersion(info.version);
      setUpdate(info.update as UpdateState);
      if (info.track === "stable" || info.track === "nightly") showTrack(info.track);
      const quick = (info as { quickShortcut?: unknown }).quickShortcut;
      setQuickShortcut(typeof quick === "string" ? quick : null);
    });
    return bridge.onUpdateState?.((state) => setUpdate(state as UpdateState));
  }, []);
  const setTrack = (next: UpdateTrack) => {
    showTrack(next);
    void window.openBot?.setUpdateTrack?.(next);
  };
  return { version, update, track, setTrack, quickShortcut };
}

export const checkForUpdates = () => void window.openBot?.checkForUpdates?.();
export const installUpdate = () => void window.openBot?.installUpdate?.();

/** "Nov 27, 1:40 PM" for a commit time. */
export const buildTime = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
