import * as Updates from "expo-updates";
import { useEffect } from "react";
import { AppState } from "react-native";

/** Don't ask the gateway again within this long (foregrounding is frequent). */
const RECHECK_MS = 60_000;

/**
 * Over-the-air updates from the gateway (release builds with updates configured; see
 * app.config.ts). expo-updates already checks on launch; this also checks whenever the app comes
 * back to the foreground, and once an update is downloaded, switches to it the next time the app
 * goes to the background, so it's simply there the next time you look.
 */
export function useAppUpdates() {
  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;
    let checking = false;
    let ready = false;
    let lastCheck = 0;
    const check = async () => {
      if (checking || ready || Date.now() - lastCheck < RECHECK_MS) return;
      checking = true;
      lastCheck = Date.now();
      try {
        const result = await Updates.checkForUpdateAsync();
        if (result.isAvailable) ready = (await Updates.fetchUpdateAsync()).isNew;
      } catch {
        // Offline, gateway down, or the launch check is still running: try again next time.
      } finally {
        checking = false;
      }
    };
    void check();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
      else if (state === "background" && ready) void Updates.reloadAsync().catch(() => undefined);
    });
    return () => subscription.remove();
  }, []);
}

/**
 * Gets the gateway's update and restarts into it, for an app that can't connect without it. Only
 * comes back when that didn't work, with why.
 */
export async function updateNow(): Promise<string> {
  const reinstall = "This needs a new build of the app. Install the latest one on this phone.";
  if (__DEV__ || !Updates.isEnabled) return reinstall;
  try {
    if (!(await Updates.checkForUpdateAsync()).isAvailable) return reinstall;
    await Updates.fetchUpdateAsync();
    await Updates.reloadAsync();
    return "Restarting…";
  } catch (e) {
    return `Couldn't get the update: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** For Settings → About: which update is running, if not the one the app was built with. */
export const runningUpdate = (): string | null => {
  if (!Updates.isEnabled || Updates.isEmbeddedLaunch || !Updates.createdAt) return null;
  return `Updated ${Updates.createdAt.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })}`;
};
