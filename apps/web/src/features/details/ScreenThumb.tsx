import type { ScreenFrame } from "@open-bot/contracts";
import { Monitor } from "lucide-react";
import { useEffect, useState } from "react";

import { cx, Spinner } from "../../components/ui.tsx";
import { useClient, useGatewayStream } from "@open-bot/client/rpc/hooks";
import {
  defaultDisplay,
  desktopArg,
  loadComputerInfo,
  useComputerInfo,
  useComputerTarget,
} from "@open-bot/client/state/computer";
import { setComputerOpen } from "../../state/ui.ts";

const THUMB = { intervalMs: 1000, scale: 0.2, quality: 40 } as const;

/**
 * The details pane's live 16:10 preview. Streams at ~1 fps and low scale, only while the pane is
 * visible and the window is focused; after the window loses focus it shows "Computer is asleep"
 * until clicked (or until the bot starts using the computer).
 */
export function ScreenThumb({
  botName,
  visible,
  active,
}: {
  botName: string;
  /** The pane is on screen and the full computer view is closed. */
  visible: boolean;
  /** The bot is using computer tools right now. */
  active: boolean;
}) {
  const desktop = useComputerTarget((s) => s.desktop);
  const client = useClient();
  const info = useComputerInfo((s) => s.info);
  const infoError = useComputerInfo((s) => s.error);
  const [awake, setAwake] = useState(() => document.visibilityState === "visible");
  const [settled, setSettled] = useState(false);
  const [frame, setFrame] = useState<ScreenFrame | null>(null);

  useEffect(() => {
    if (client && visible) void loadComputerInfo();
  }, [client, visible]);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(visible), visible ? 300 : 0);
    return () => clearTimeout(timer);
  }, [visible]);

  useEffect(() => {
    const sleep = () => setAwake(false);
    const onVisibility = () => {
      if (document.visibilityState !== "visible") sleep();
    };
    const wake = () => setAwake(true);
    window.addEventListener("focus", wake);
    window.addEventListener("blur", sleep);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", wake);
      window.removeEventListener("blur", sleep);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // The bot reaching for the computer wakes the preview.
  if (active && !awake && document.visibilityState === "visible") setAwake(true);

  const streaming = visible && settled && awake && info?.canCapture === true;
  const streamError = useGatewayStream({
    open: (c) =>
      streaming
        ? c["computer.screen"]({ ...desktopArg(), display: defaultDisplay(info), ...THUMB })
        : null,
    onItem: setFrame,
    deps: [streaming, info, desktop],
    retryMs: 4000,
  });

  const unavailable = info !== null && !info.canCapture;
  const label = unavailable
    ? "Screen capture is unavailable"
    : !awake
      ? "Preview paused"
      : streamError
        ? "Can't show the screen"
        : !frame
          ? "Connecting…"
          : null;

  const onClick = () => {
    if (unavailable) return;
    if (!awake) setAwake(true);
    else setComputerOpen(true);
  };

  return (
    <figure className="flex flex-col items-center gap-2">
      <button
        type="button"
        onClick={onClick}
        disabled={unavailable}
        title={
          unavailable
            ? (info?.detail ?? undefined)
            : !awake
              ? "Wake the computer preview"
              : "Open computer"
        }
        className={cx(
          "group relative block cursor-pointer aspect-[16/10] w-full overflow-hidden rounded-2xl bg-card transition-shadow duration-200",
          active ? "shadow-[0_0_0_1.5px_var(--purple)]" : "shadow-[inset_0_0_0_1px_var(--ink-10)]",
        )}
      >
        {frame && awake && !streamError ? (
          <img
            src={`data:${frame.mime};base64,${frame.data}`}
            alt={`${botName}'s screen`}
            draggable={false}
            className="absolute inset-0 size-full object-cover select-none"
          />
        ) : null}
        {label ? (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-ink-40">
            {label === "Connecting…" && !infoError ? (
              <Spinner className="size-4" />
            ) : (
              <Monitor className="size-5 [stroke-width:1.5]" />
            )}
            <span className="px-4 text-center text-[13px] leading-[18px]">
              {infoError && !info ? infoError : label}
            </span>
          </span>
        ) : (
          <span className="absolute inset-0 grid place-items-center bg-black/35 text-[14px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            Open computer ↗
          </span>
        )}
      </button>
    </figure>
  );
}
