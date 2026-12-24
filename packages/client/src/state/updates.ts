import type { Track, Updates } from "@open-bot/contracts";
import { useEffect, useState } from "react";

import { call } from "../rpc/gateway.ts";
import { useConnection } from "./connection.ts";

/**
 * Settings → About → Update track. The gateway follows a track and every app follows the gateway, so
 * there's one pick, on any device. Null while loading, and on a gateway that's updated by hand.
 */
export function useUpdates() {
  const client = useConnection((s) => s.client);
  const follows = useConnection((s) => s.serverInfo?.track !== undefined);
  const [updates, setUpdates] = useState<Updates | null>(null);
  const [error, setError] = useState<string | null>(null);
  const moving = updates !== null && updates.moving !== null;
  useEffect(() => {
    if (!client || !follows) return;
    let cancelled = false;
    const load = () =>
      call((c) => c["updates.get"]()).then(
        (next) => {
          if (!cancelled) setUpdates(next);
        },
        () => undefined, // the gateway is restarting: asked again once it's back
      );
    void load();
    const timer = setInterval(load, moving ? 2000 : 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [client, follows, moving]);
  const pick = async (track: Track) => {
    setError(null);
    try {
      setUpdates(await call((c) => c["updates.setTrack"]({ track })));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return { updates: follows ? updates : null, error, pick };
}

const STABLE = "Fewer updates, each tried out on Nightly first.";
const NIGHTLY = "The newest changes, once a day. Things may break.";
export const TRACKS = [
  { value: "stable", label: "Stable", detail: STABLE },
  { value: "nightly", label: "Nightly", detail: NIGHTLY },
] as const;

/** Not while the gateway is on its way: until then (it can wait for a bot), it's not too late. */
export const canPick = (u: Updates): boolean =>
  u.blocked === null && (u.moving === null || u.moving.waitingFor.length > 0);

/** What the row says under "Update track". */
export function trackText(u: Updates): string {
  if (u.moving) {
    const { to, waitingFor } = u.moving;
    return waitingFor.length
      ? `Moving to ${to} once ${names(waitingFor)} ${waitingFor.length > 1 ? "are" : "is"} done.`
      : `Moving to ${to}… The gateway restarts in a moment.`;
  }
  const versions = `Stable is ${u.stable ?? "not out yet"}, Nightly is ${u.nightly ?? "not out yet"}.`;
  const what = u.track === "stable" ? STABLE : NIGHTLY;
  return `${what} Your gateway and all your apps follow it. ${u.blocked ?? versions}`;
}
const names = (list: ReadonlyArray<string>) =>
  list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? "");
