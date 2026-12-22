import type { ComputerInfo } from "@open-bot/contracts";
import { useEffect } from "react";
import { create } from "zustand";

import { call } from "../rpc/gateway.ts";

/**
 * Which desktop the computer views show: a bot's own desktop (its id) or, when null, the host's
 * live desktop (docs/bot-desktops.md). Opening the computer from a bot's chat picks that bot's.
 */
export const useComputerTarget = create<{ readonly desktop: string | null }>(() => ({
  desktop: null,
}));

/** `{ desktop }` for computer.screen / computer.input / the video stream, or nothing. */
export const desktopArg = (): { desktop?: string } => {
  const desktop = useComputerTarget.getState().desktop;
  return desktop ? { desktop } : {};
};

/** Info for the targeted desktop, shared by the details thumbnail and the full computer view. */
export const useComputerInfo = create<{
  readonly info: ComputerInfo | null;
  readonly error: string | null;
  /** The desktop `info` describes. */
  readonly desktop: string | null;
}>(() => ({ info: null, error: null, desktop: null }));

let inflight: Promise<void> | null = null;

export function loadComputerInfo(force = false): Promise<void> {
  const desktop = useComputerTarget.getState().desktop;
  const current = useComputerInfo.getState();
  if (!force && current.desktop === desktop && (current.info || inflight))
    return inflight ?? Promise.resolve();
  const run = call((c) =>
    desktop ? c["computer.desktopInfo"]({ botId: desktop }) : c["computer.getInfo"](),
  )
    .then((info) => {
      if (useComputerTarget.getState().desktop === desktop)
        useComputerInfo.setState({ info, error: null, desktop });
    })
    .catch((e: unknown) =>
      useComputerInfo.setState({ error: e instanceof Error ? e.message : String(e), desktop }),
    )
    .finally(() => {
      if (inflight === run) inflight = null;
    });
  inflight = run;
  return run;
}

/** Point the computer views at a desktop and refresh its info. */
export function setComputerTarget(desktop: string | null) {
  if (useComputerTarget.getState().desktop === desktop) return;
  useComputerTarget.setState({ desktop });
  useComputerInfo.setState({ info: null, error: null, desktop });
  void loadComputerInfo(true);
}

/** A bot's desktop if it uses its own, else the host's. */
export const desktopFor = (bot: {
  readonly id: string;
  readonly computerUse: boolean;
  readonly computerDesktop: "own" | "mine";
}): string | null => (bot.computerUse && bot.computerDesktop === "own" ? bot.id : null);

export const defaultDisplay = (info: ComputerInfo | null): string | null =>
  info?.displays.find((d) => d.focused)?.name ?? info?.displays[0]?.name ?? null;

export type Quality = "low" | "medium" | "high";
export type Fps = 15 | 30 | 60;

/** Video presets (H.264 width / bitrate) and the JPEG fallback's scale / quality. */
export const QUALITY: Record<
  Quality,
  { width: number | null; kbps: number; scale: number; quality: number }
> = {
  low: { width: 1280, kbps: 2500, scale: 0.5, quality: 50 },
  medium: { width: 1600, kbps: 5000, scale: 0.75, quality: 65 },
  high: { width: null, kbps: 9000, scale: 1, quality: 82 },
};

/**
 * While the user is in control (Take control), bots are paused on the desktop being shown: tell
 * the gateway now, renew every 20 s (it lapses after a minute, so a vanished app can't pause a
 * bot forever), and let go when control ends or the desktop changes.
 */
export function useControlLease(control: boolean) {
  const desktop = useComputerTarget((s) => s.desktop);
  useEffect(() => {
    if (!control) return;
    const target = desktop ? { desktop } : {};
    const renew = () =>
      void call((c) => c["computer.control"]({ active: true, ...target })).catch(() => {});
    renew();
    const timer = setInterval(renew, 20_000);
    return () => {
      clearInterval(timer);
      void call((c) => c["computer.control"]({ active: false, ...target })).catch(() => {});
    };
  }, [control, desktop]);
}
