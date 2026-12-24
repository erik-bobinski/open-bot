import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * app.json plus over-the-air updates from your own gateway (see apps/gateway/src/appUpdates.ts).
 *
 * A release build gets updates when both are set at build time:
 * - EXPO_PUBLIC_GATEWAY_URL: the gateway it fetches updates from (also the Connect screen default)
 * - OPEN_BOT_UPDATES_CERT: path to the gateway's update-signing certificate
 *   (`curl <gateway>/api/app-updates/certificate`), so the app only runs updates published from
 *   that gateway. Without it, updates stay off rather than accepting unsigned code.
 *
 * The runtime version is the app version: bump `version` in app.json whenever native code changes
 * (a new native module, permission or plugin), so older installs never get JavaScript they can't
 * run. Publish with `pnpm --filter @open-bot/mobile publish-update`.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const gateway = process.env.EXPO_PUBLIC_GATEWAY_URL?.trim().replace(/\/+$/, "");
  const certificate = process.env.OPEN_BOT_UPDATES_CERT?.trim();
  return {
    ...config,
    name: config.name ?? "Open Bot",
    slug: config.slug ?? "open-bot",
    runtimeVersion: config.version ?? "0.0.0",
    // Open Bot's version, the same as the gateway's (publish-update.mjs); `version` is this build's.
    extra: { ...config.extra, release: process.env.OPEN_BOT_VERSION ?? null },
    updates:
      gateway && certificate
        ? {
            enabled: true,
            url: `${gateway}/api/app-updates/manifest`,
            // Check on every launch without waiting: a new update is downloaded in the background
            // and used from the next launch (the app also switches to it when backgrounded).
            checkAutomatically: "ON_LOAD",
            fallbackToCacheTimeout: 0,
            codeSigningCertificate: certificate,
            codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
          }
        : { enabled: false },
  };
};
