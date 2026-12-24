import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { GatewayError, type Track, type Updates } from "@open-bot/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { GatewayConfig } from "../config.ts";
import { BUILD } from "../version.ts";
import {
  APPS,
  canMoveTo,
  desktopDir,
  desktopFeed,
  type DesktopOs,
  readState,
  readTrack,
  releasesDir,
  versionAt,
  writeTrack,
} from "./layout.ts";

/**
 * The gateway's side of its own updates. It only says and records which track to follow; cli.ts,
 * run by systemd when that changes, does the moving, since that restarts this process.
 */

/** Whether this gateway is the release `current` is on, rather than a checkout someone looks after. */
const managed = (dataDir: string): boolean => {
  try {
    const current = NodeFS.realpathSync(NodePath.join(releasesDir(dataDir), "current"));
    return current === NodeFS.realpathSync(NodePath.resolve(import.meta.dirname, "../../../.."));
  } catch {
    return false;
  }
};

export const trackOf = (dataDir: string): Track | undefined =>
  managed(dataDir) ? readTrack(dataDir) : undefined;

export const updatesOf = (dataDir: string): Updates => {
  const track = readTrack(dataDir);
  const { moving, problem, failed } = readState(dataDir);
  const to = versionAt(dataDir, track);
  // Picked just now, and cli.ts is only starting.
  const soon = to !== null && to !== versionAt(dataDir, "current") && to !== failed;
  const other = track === "stable" ? "nightly" : "stable";
  const version = versionAt(dataDir, other);
  const name = other === "stable" ? "Stable" : "Nightly";
  return {
    track,
    stable: versionAt(dataDir, "stable"),
    nightly: versionAt(dataDir, "nightly"),
    blocked: !version
      ? `There's no ${name} version yet.`
      : canMoveTo(dataDir, version)
        ? null
        : `${name} is still ${version}, from before you could switch here. You can pick it once a newer version is ${name}.`,
    moving: moving ?? (soon ? { to, waitingFor: [] } : null),
    problem,
  };
};

export const setTrack = (dataDir: string, track: Track): Effect.Effect<Updates, GatewayError> =>
  Effect.gen(function* () {
    const now = updatesOf(dataDir);
    if (now.track === track) return now;
    if (now.blocked) return yield* new GatewayError({ message: now.blocked });
    writeTrack(dataDir, track);
    return updatesOf(dataDir);
  });

/**
 * What desktop apps ask for to see if there's an update: the newest build this gateway goes with. The
 * `nightly` address is what Windows apps up to 0.3.85 on that track use; both are the same now.
 */
const feedRoute = (os: DesktopOs, path: `/${string}`) =>
  HttpRouter.add(
    "GET",
    path,
    Effect.gen(function* () {
      const { dataDir } = yield* GatewayConfig;
      const none = HttpServerResponse.text("No build yet.", { status: 404 });
      const file = desktopFeed(dataDir, os, BUILD.version);
      if (!file) return none;
      return yield* HttpServerResponse.file(file, { contentType: "text/yaml" }).pipe(
        Effect.map(HttpServerResponse.setHeader("cache-control", "no-cache")),
        Effect.orElseSucceed(() => none),
      );
    }),
  );

export const DesktopFeedRoutes = Layer.mergeAll(
  feedRoute("win", `/downloads/desktop/win/${APPS.win.feed}`),
  feedRoute("win", `/downloads/desktop/nightly/win/${APPS.win.feed}`),
  feedRoute("mac", `/downloads/desktop/mac/${APPS.mac.feed}`),
  HttpRouter.add(
    "GET",
    "/downloads/desktop/nightly/win/:file",
    Effect.gen(function* () {
      const { dataDir } = yield* GatewayConfig;
      const { file = "" } = yield* HttpRouter.params;
      const none = HttpServerResponse.text("Not found.", { status: 404 });
      if (!/^Open-Bot-Setup-[\d.]+\.exe(\.blockmap)?$/.test(file)) return none;
      return yield* HttpServerResponse.file(NodePath.join(desktopDir(dataDir, "win"), file)).pipe(
        Effect.orElseSucceed(() => none),
      );
    }),
  ),
);
