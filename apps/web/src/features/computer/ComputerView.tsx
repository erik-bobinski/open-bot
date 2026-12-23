import {
  ChevronDown,
  Expand,
  Eye,
  Minimize2,
  MoreHorizontal,
  PanelRightClose,
  Plus,
  Shrink,
  SquareTerminal,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import { ErrorBoundary } from "../../components/ErrorBoundary.tsx";
import { ConfirmDialog, cx, ICON, Spinner, useEscape, useFocusTrap } from "../../components/ui.tsx";
import { Select } from "../../components/Select.tsx";
import type { LaunchApp } from "@open-bot/contracts";
import { call } from "@open-bot/client/rpc/gateway";
import { useClient } from "@open-bot/client/rpc/hooks";
import { toast } from "@open-bot/client/state/toast";
import { useActivity } from "@open-bot/client/state/activity";
import {
  defaultDisplay,
  desktopArg,
  loadComputerInfo,
  setComputerTarget,
  useComputerInfo,
  useComputerTarget,
  useControlLease,
  type Fps,
  type Quality,
} from "@open-bot/client/state/computer";
import { setComputerOpen, useUi } from "../../state/ui.ts";
import { ScreenStage } from "./ScreenTab.tsx";
import { TerminalPane } from "./TerminalPane.tsx";
import { downloadBlob, recordingSupported, startRecording, type Recording } from "./recorder.ts";

interface TermTab {
  readonly id: number;
  readonly title: string;
  readonly running?: boolean;
}

/**
 * Full-window computer view over the dimmed app. Opens in "Watching" (view only);
 * Take control forwards mouse and keyboard until "I'm done". The terminal is a secondary toggle.
 * Stays mounted (hidden) after the first open so terminal PTYs survive closing it.
 */
export function ComputerHost() {
  const open = useUi((s) => s.computerOpen);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return mounted ? (
    <ErrorBoundary onClose={() => setComputerOpen(false)}>
      <ComputerOverlay open={open} />
    </ErrorBoundary>
  ) : null;
}

const mac = (): boolean => {
  try {
    return window.openBot?.platform === "darwin";
  } catch {
    return false;
  }
};

function ComputerOverlay({ open }: { open: boolean }) {
  const client = useClient();
  const info = useComputerInfo((s) => s.info);
  const target = useComputerTarget((s) => s.desktop);
  const bots = useActivity((s) => s.bots);
  // Bots with a desktop of their own, for the switcher (docs/bot-desktops.md).
  const ownDesktops = useMemo(
    () =>
      Object.values(bots)
        .filter((b) => b.computerUse && b.computerDesktop === "own")
        .sort((a, b) => a.name.localeCompare(b.name)),
    [bots],
  );
  const error = useComputerInfo((s) => s.error);
  const [control, setControl] = useState(false);
  // Bots on this desktop pause while you're in control.
  useControlLease(control);
  const [display, setDisplay] = useState<string | null>(null);
  const [fps, setFps] = useState<Fps>(30);
  const [quality, setQuality] = useState<Quality>("medium");
  const [hasFrame, setHasFrame] = useState(false);
  // The top bar already shows "In control"; the banner is a brief hint, then gets out of the way.
  const [controlHint, setControlHint] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const takeControl = () => {
    setControl(true);
    setControlHint(true);
    clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setControlHint(false), 3500);
  };
  useEffect(() => () => clearTimeout(hintTimer.current), []);
  const [showTerminal, setShowTerminal] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void root.current?.requestFullscreen().catch(() => undefined);
  };
  const [terms, setTerms] = useState<ReadonlyArray<TermTab>>([]);
  const [activeTerm, setActiveTerm] = useState<number | null>(null);
  const nextId = useRef(1);
  const root = useRef<HTMLDivElement>(null);

  useFocusTrap(root, open);
  useEffect(() => {
    if (client && open) void loadComputerInfo(true);
  }, [client, open]);

  // Closing (or losing the connection) always hands control back.
  if ((!open || !client) && control) setControl(false);
  const shownDisplay = info?.displays.some((d) => d.name === display)
    ? display
    : defaultDisplay(info);

  const releaseControl = () => {
    setControl(false);
    requestAnimationFrame(() =>
      root.current?.querySelector<HTMLButtonElement>("[data-take-control]")?.focus(),
    );
  };

  const close = () => {
    setControl(false);
    setComputerOpen(false);
  };
  // While in control, Esc belongs to the remote desktop; "I'm done" or the collapse button exit.
  useEscape(close, open && !control);

  const addTerminal = () => {
    const id = nextId.current++;
    setTerms((t) => [...t, { id, title: "shell" }]);
    setActiveTerm(id);
    setShowTerminal(true);
  };
  const toggleTerminal = () => {
    if (!showTerminal && terms.length === 0 && info?.canTerminal) addTerminal();
    else setShowTerminal((v) => !v);
  };
  const [confirmClose, setConfirmClose] = useState<number | null>(null);
  const closeTerminal = (id: number) => {
    setConfirmClose(null);
    const rest = terms.filter((x) => x.id !== id);
    setTerms(rest);
    if (activeTerm === id) setActiveTerm(rest.at(-1)?.id ?? null);
    if (rest.length === 0) setShowTerminal(false);
  };

  // Dark in the light theme too, and so must be what the window's own buttons are drawn for.
  useEffect(() => {
    if (!open) return;
    void window.openBot?.setDarkCorner?.(true);
    return () => void window.openBot?.setDarkCorner?.(false);
  }, [open]);

  return (
    <div
      ref={root}
      role={open ? "dialog" : undefined}
      aria-modal={open || undefined}
      aria-label="Computer"
      tabIndex={-1}
      inert={!open}
      onKeyDownCapture={(e) => {
        if (!control || e.code !== "Escape" || !e.ctrlKey || !e.altKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        releaseControl();
      }}
      className={cx(
        "window-edge fixed inset-0 z-40 animate-fade-in flex-col pt-[var(--strip)] bg-[#141414] text-white outline-none [color-scheme:dark]",
        open ? "flex" : "hidden",
      )}
    >
      {/* Top: which desktop, and the window controls (the screen itself stays clear). */}
      <div
        className={cx(
          "app-drag flex h-14 shrink-0 items-center gap-2 pr-[calc(0.75rem+var(--beside))]",
          mac() ? "pl-[80px]" : "pl-4",
        )}
      >
        {ownDesktops.length ? (
          <Select
            variant="bar"
            label="Desktop"
            value={target ?? ""}
            onChange={(id) => setComputerTarget(id || null)}
            options={[
              { value: "", label: `My desktop · ${info?.hostname ?? "gateway"}` },
              {
                label: "Bots' computers",
                options: ownDesktops.map((b) => ({ value: b.id, label: `${b.name}'s computer` })),
              },
            ]}
          />
        ) : (
          <span className="min-w-0 truncate text-[14px] text-white/50">{info?.hostname ?? ""}</span>
        )}
        <div className="flex-1" />
        <RoundButton
          label={showTerminal ? "Hide terminal" : "Terminal"}
          pressed={showTerminal}
          disabled={!info?.canTerminal}
          title={info && !info.canTerminal ? `Terminal unavailable: ${info.detail}` : undefined}
          onClick={toggleTerminal}
        >
          <SquareTerminal className={ICON} />
        </RoundButton>
        <RoundButton
          label={fullscreen ? "Exit full screen" : "Full screen"}
          onClick={toggleFullscreen}
        >
          {fullscreen ? <Shrink className={ICON} /> : <Expand className={ICON} />}
        </RoundButton>
        <RoundButton label="Close computer (Esc)" onClick={close}>
          <Minimize2 className={ICON} />
        </RoundButton>
      </div>

      {/* Stage */}
      <div
        className={cx(
          "flex min-h-0 flex-1 gap-3 px-3 pb-2 sm:px-10",
          showTerminal ? "max-lg:flex-col" : "",
        )}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !control) close();
        }}
      >
        <div className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center">
          {!info ? (
            <div className="flex items-center gap-2 text-[14px] text-white/60">
              {error ? <span className="text-[#ff8a94]">{error}</span> : <Spinner />}
            </div>
          ) : (
            <ScreenStage
              info={info}
              active={open}
              control={control}
              display={shownDisplay}
              fps={fps}
              quality={quality}
              onFrame={() => setHasFrame(true)}
            />
          )}
          {control && controlHint ? (
            <div className="absolute top-2 left-1/2 flex max-w-[calc(100%-16px)] -translate-x-1/2 animate-pop-in items-center gap-3 rounded-full bg-computer-bar px-3.5 py-2 text-[14px] shadow-pop">
              <span className="size-2 shrink-0 rounded-full bg-purple" />
              <span className="truncate">
                <span className="font-medium">You're in control</span>
                <span className="text-white/60">
                  {" "}
                  · your mouse and keyboard go to {info?.hostname ?? "the computer"}· Ctrl+Alt+Esc
                  releases control
                </span>
              </span>
            </div>
          ) : null}
        </div>

        {terms.length > 0 ? (
          <div
            className={cx(
              "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg bg-[#101010] shadow-[0_0_0_0.5px_rgb(255_255_255/0.12)]",
              "lg:w-[42%] lg:max-w-[720px] max-lg:h-[45%]",
              !showTerminal && "hidden",
            )}
          >
            <div className="flex h-9 shrink-0 items-center gap-1 px-1.5 shadow-[inset_0_-0.5px_0_rgb(255_255_255/0.1)]">
              <div
                role="tablist"
                aria-label="Terminals"
                className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
              >
                {terms.map((t, i) => (
                  <TermTabButton
                    key={t.id}
                    active={activeTerm === t.id}
                    onSelect={() => setActiveTerm(t.id)}
                    onClose={() => (t.running ? setConfirmClose(t.id) : closeTerminal(t.id))}
                  >
                    {t.title}
                    {terms.length > 1 ? <span className="text-white/40">{i + 1}</span> : null}
                  </TermTabButton>
                ))}
              </div>
              <button
                type="button"
                onClick={addTerminal}
                aria-label="New terminal"
                title="New terminal"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-white/60 hover:bg-white/10 hover:text-white"
              >
                <Plus className={ICON} />
              </button>
              <button
                type="button"
                onClick={() => setShowTerminal(false)}
                aria-label="Hide terminal"
                title="Hide terminal (shells keep running)"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-white/60 hover:bg-white/10 hover:text-white"
              >
                {/* The panel sits beside the screen on wide windows and below it on narrow ones. */}
                <PanelRightClose className={cx(ICON, "max-lg:hidden")} />
                <ChevronDown className={cx(ICON, "lg:hidden")} />
              </button>
            </div>
            <div className="relative min-h-0 flex-1">
              {terms.map((t) => (
                <div key={t.id} className={cx("absolute inset-0", activeTerm !== t.id && "hidden")}>
                  <TerminalPane
                    visible={open && showTerminal && activeTerm === t.id}
                    onRunning={(running) =>
                      setTerms((all) => all.map((x) => (x.id === t.id ? { ...x, running } : x)))
                    }
                    onTitle={(title) =>
                      setTerms((all) => all.map((x) => (x.id === t.id ? { ...x, title } : x)))
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {confirmClose !== null ? (
        <ConfirmDialog
          title="Close this terminal?"
          confirmLabel="Close terminal"
          onConfirm={() => closeTerminal(confirmClose)}
          onClose={() => setConfirmClose(null)}
        >
          Something is still running in it. Closing stops its shell.
        </ConfirmDialog>
      ) : null}

      {/* Control pill: what you're doing, how to get out, and the one action. */}
      <div className="flex shrink-0 items-center justify-center gap-2 px-3 pt-1 pb-4">
        <div className="flex h-11 items-center gap-1 rounded-full bg-[#1e1e1e]/95 py-1 pr-1 pl-3.5 shadow-[0_10px_30px_rgb(0_0_0/0.5),0_0_0_1px_rgb(255_255_255/0.1)] backdrop-blur">
          {control ? (
            <>
              <span className="size-2 rounded-full bg-purple" />
              <span className="ml-1.5 text-[15px] font-medium">In control</span>
              <span className="mx-2.5 h-4 w-px bg-white/15" />
              <Kbd>Ctrl</Kbd>
              <Kbd>Alt</Kbd>
              <Kbd>Esc</Kbd>
              <span className="mr-2 ml-1.5 text-[14px] text-white/55 max-sm:hidden">release</span>
              <PillButton onClick={releaseControl}>I'm done</PillButton>
            </>
          ) : (
            <>
              <Eye className="size-4 text-white/70 [stroke-width:1.75]" />
              <span className="ml-1.5 text-[15px] font-medium">Watching</span>
              <span className="mx-2.5 h-4 w-px bg-white/15" />
              <Kbd>Esc</Kbd>
              <span className="mr-2 ml-1.5 text-[14px] text-white/55">exit</span>
              <PillButton
                takeControlButton
                onClick={takeControl}
                disabled={!info?.canControl || !hasFrame}
                title={
                  info && !info.canControl
                    ? info.detail
                    : "Use your mouse and keyboard on the computer"
                }
              >
                Take control
              </PillButton>
            </>
          )}
        </div>
        <RecordButton
          disabled={!hasFrame}
          root={root}
          name={target ? (bots[target]?.name ?? "bot") : (info?.hostname ?? "desktop")}
        />
        <SettingsMenu
          apps={info?.apps ?? []}
          displays={info?.displays ?? []}
          display={shownDisplay}
          onDisplay={setDisplay}
          fps={fps}
          onFps={setFps}
          quality={quality}
          onQuality={setQuality}
        />
      </div>
    </div>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="mx-0.5 rounded-md bg-white/10 px-1.5 py-0.5 font-sans text-[12.5px] text-white/75">
      {children}
    </kbd>
  );
}

function PillButton({
  children,
  onClick,
  disabled,
  title,
  takeControlButton,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  takeControlButton?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      data-take-control={takeControlButton ? true : undefined}
      className="inline-flex h-9 items-center rounded-full bg-white px-4 text-[15px] font-medium text-[#141414] transition-colors hover:bg-white/85 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function RoundButton({
  label,
  children,
  onClick,
  pressed,
  disabled,
  title,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  title?: string | undefined;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      className={cx(
        "inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40",
        pressed
          ? "bg-white/20 text-white"
          : "bg-white/10 text-white/80 hover:bg-white/15 hover:text-white",
      )}
    >
      {children}
    </button>
  );
}

/** Record button: a red dot; while recording, the time and Stop; then Download. */
function RecordButton({
  disabled,
  root,
  name,
}: {
  disabled: boolean;
  root: RefObject<HTMLDivElement | null>;
  name: string;
}) {
  const [rec, setRec] = useState<Recording | null>(null);
  const [done, setDone] = useState<Blob | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [rec]);
  if (!recordingSupported()) return null;
  const secs = rec ? Math.max(0, Math.floor((now - rec.startedAt) / 1000)) : 0;
  const base =
    "inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-[#1e1e1e]/95 shadow-[0_10px_30px_rgb(0_0_0/0.5),0_0_0_1px_rgb(255_255_255/0.1)]";
  if (done)
    return (
      <div className={cx(base, "px-1.5")}>
        <PillButton
          onClick={() => {
            downloadBlob(
              done,
              `${name.replace(/[^\w.-]+/g, "-")}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.webm`,
            );
            setDone(null);
          }}
        >
          Download recording
        </PillButton>
        <button
          type="button"
          onClick={() => setDone(null)}
          className="h-9 rounded-full px-3 text-[15px] text-white/70 hover:bg-white/10 hover:text-white"
        >
          Discard
        </button>
      </div>
    );
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={rec ? "Stop recording" : "Record"}
      title={rec ? "Stop recording" : "Record the screen"}
      onClick={() => {
        if (rec) {
          void rec.stop().then((blob) => {
            setRec(null);
            if (blob) setDone(blob);
            else toast("Nothing was recorded.");
          });
          return;
        }
        try {
          setNow(Date.now());
          setRec(
            startRecording(
              () =>
                root.current?.querySelector<HTMLCanvasElement | HTMLImageElement>(
                  "[data-screen]",
                ) ?? null,
            ),
          );
        } catch (e) {
          toast(e instanceof Error ? e.message : String(e));
        }
      }}
      className={cx(base, rec ? "pr-4 pl-3.5" : "w-11 justify-center", "disabled:opacity-40")}
    >
      <span
        className={cx(
          "block rounded-full bg-[#ff3b3b] ring-2 ring-[#ff3b3b]/30",
          rec ? "size-2.5 animate-pulse rounded-[3px]" : "size-3.5",
        )}
      />
      {rec ? (
        <span className="text-[15px] font-medium tabular-nums">
          {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}
        </span>
      ) : null}
    </button>
  );
}

/** Less-used controls (Open an app, display, frame rate, quality) behind one button. */
function SettingsMenu({
  apps,
  displays,
  display,
  onDisplay,
  fps,
  onFps,
  quality,
  onQuality,
}: {
  apps: ReadonlyArray<LaunchApp>;
  displays: ReadonlyArray<{ name: string; width: number; height: number }>;
  display: string | null;
  onDisplay: (d: string | null) => void;
  fps: Fps;
  onFps: (f: Fps) => void;
  quality: Quality;
  onQuality: (q: Quality) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="More"
        aria-expanded={open}
        title="Open an app, display and quality"
        onClick={() => setOpen(!open)}
        className="inline-flex size-11 items-center justify-center rounded-full bg-[#1e1e1e]/95 text-white/80 shadow-[0_10px_30px_rgb(0_0_0/0.5),0_0_0_1px_rgb(255_255_255/0.1)] hover:text-white"
      >
        <MoreHorizontal className={ICON} />
      </button>
      {open ? (
        <div className="absolute right-0 bottom-[52px] z-10 flex w-[240px] animate-pop-in flex-col gap-2 rounded-2xl bg-[#1e1e1e] p-3 shadow-[0_10px_30px_rgb(0_0_0/0.6),0_0_0_1px_rgb(255_255_255/0.1)]">
          {apps.length ? (
            <div className="flex flex-col gap-1">
              <span className="px-1 text-[13px] text-white/50">Open on this computer</span>
              <div className="flex flex-wrap gap-1">
                {apps.map((app) => (
                  <button
                    key={app}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      void openApp(app);
                    }}
                    className="h-8 rounded-full bg-white/10 px-3 text-[14px] hover:bg-white/15"
                  >
                    {APP_LABELS[app]}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {displays.length > 1 ? (
            <Select
              variant="bar"
              label="Display"
              value={display ?? ""}
              onChange={(name) => onDisplay(name || null)}
              options={displays.map((d) => ({
                value: d.name,
                label: `${d.name} · ${d.width}×${d.height}`,
              }))}
            />
          ) : null}
          <Select
            variant="bar"
            label="Frame rate"
            value={`${fps}`}
            onChange={(value) => onFps(value === "15" ? 15 : value === "30" ? 30 : 60)}
            options={[
              { value: "15", label: "15 fps" },
              { value: "30", label: "30 fps" },
              { value: "60", label: "60 fps" },
            ]}
          />
          <Select
            variant="bar"
            label="Quality"
            value={quality}
            onChange={onQuality}
            options={[
              { value: "low", label: "Low quality" },
              { value: "medium", label: "Medium quality" },
              { value: "high", label: "High quality" },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}

function TermTabButton({
  active,
  onSelect,
  onClose,
  children,
}: {
  active: boolean;
  onSelect: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={cx(
        "flex h-7 shrink-0 items-center rounded-lg text-[14px] transition-colors duration-100",
        active ? "bg-white/12 text-white" : "text-white/60 hover:bg-white/8 hover:text-white",
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        onClick={onSelect}
        className="flex h-full items-center gap-1.5 px-2"
      >
        <SquareTerminal className="size-3.5 [stroke-width:1.5]" />
        {children}
      </button>
      <button
        type="button"
        aria-label="Close terminal"
        onClick={onClose}
        className="mr-1 inline-flex size-5 items-center justify-center rounded text-white/40 hover:bg-white/10 hover:text-white"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}

const APP_LABELS: Record<LaunchApp, string> = {
  browser: "Browser",
  files: "Files",
  terminal: "Terminal",
};

/** The Open menu: start an app on the desktop being shown (a bot's own, or the host's). */
function openApp(app: LaunchApp) {
  return call((c) => c["computer.openApp"]({ app, ...desktopArg() })).catch((e: unknown) =>
    toast(e instanceof Error ? e.message : String(e)),
  );
}
