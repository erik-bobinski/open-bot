import { X } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

export const cx = (...classes: Array<string | false | null | undefined>): string =>
  classes.filter(Boolean).join(" ");

/** 16px, 1.5 stroke: the one icon size used throughout. */
export const ICON = "size-4 shrink-0 [stroke-width:1.5]";

type Variant = "primary" | "accent" | "secondary" | "tonal" | "ghost" | "danger" | "destructive";
type Size = "sm" | "md";

const variants: Record<Variant, string> = {
  primary: "bg-primary text-primary-fg hover:bg-primary-hover",
  /** Blue call to action (Enable, Connect). */
  accent: "bg-accent text-white hover:bg-accent-hover",
  secondary: "bg-field text-ink hover:bg-pressed",
  /** For buttons that sit on a card fill. */
  tonal: "bg-field text-ink hover:bg-pressed",
  ghost: "bg-transparent text-ink hover:bg-hover active:bg-pressed",
  danger: "bg-red-soft text-red hover:brightness-95",
  /** Solid red for a destructive action's own button (Delete bot); white text stays readable. */
  // A fixed deep red: the dark theme's red is a light pink that white text can't be read on.
  destructive: "bg-[#c23a45] text-white hover:bg-[#d64550]",
};
/** Pill buttons: 30px for buttons in a row, 32px on their own; regular weight. */
const sizes: Record<Size, string> = {
  sm: "h-[30px] px-3 text-[14px] gap-1 rounded-full",
  md: "h-8 px-3 text-[15px] gap-1.5 rounded-full",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  loading,
  children,
  disabled,
  ...rest
}: ComponentPropsWithRef<"button"> & {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled === true || loading === true}
      className={cx(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-colors duration-100 select-none disabled:pointer-events-none disabled:opacity-40",
        variants[variant],
        sizes[size],
        className,
      )}
    >
      {loading ? <Spinner className="size-3.5" /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className,
  active,
  round,
  children,
  shortcut,
  ...rest
}: ComponentPropsWithRef<"button"> & {
  label: string;
  active?: boolean;
  /** 36px filled round header button (search, new bot, close). */
  round?: boolean;
  shortcut?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      {...rest}
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-full transition-colors duration-100 active:bg-pressed disabled:pointer-events-none disabled:opacity-35",
        round
          ? "size-9 border border-line bg-elevated text-icon hover:bg-elevated-hover"
          : "size-7 text-ink-60 hover:bg-hover hover:text-ink",
        active && (round ? "bg-elevated-hover" : "bg-hover text-ink"),
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Thin ring spinner. */
export const Spinner = ({ className }: { className?: string }) => (
  <span
    role="status"
    aria-label="Loading"
    className={cx(
      "inline-block size-4 shrink-0 animate-spin rounded-full border-[1.5px] border-current border-r-transparent opacity-60 motion-reduce:animate-none",
      className,
    )}
  />
);

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  size = "md",
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  /** Switches: 40×24 in settings rows, 32×20 in the details pane's lists. */
  size?: "sm" | "md";
}) {
  const sm = size === "sm";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex shrink-0 items-center rounded-full transition-colors duration-150 disabled:opacity-40",
        sm ? "h-5 w-8" : "h-6 w-10",
        checked ? "bg-[var(--switch-on)]" : "bg-ink-15",
      )}
    >
      <span
        className={cx(
          "absolute top-[2px] left-[2px] rounded-full bg-white shadow-[0_2px_2px_rgb(0_0_0/0.24)] transition-transform duration-200 ease-[var(--ease-spring)]",
          sm ? "size-4" : "size-5",
          checked && (sm ? "translate-x-3" : "translate-x-4"),
        )}
      />
    </button>
  );
}

/** Key caps: 11px on a tinted chip, 16px inline in text, 20px in shortcut lists. */
export const Kbd = ({
  children,
  className,
  size = "sm",
}: {
  children: ReactNode;
  className?: string;
  size?: "sm" | "md";
}) => (
  <kbd
    className={cx(
      "inline-flex items-center justify-center rounded-[4px] bg-field px-1 font-sans text-[12px] leading-none whitespace-nowrap text-ink-60 shadow-[inset_0_0_0_1px_rgb(var(--ink-rgb)/0.04)]",
      size === "md" ? "h-5 min-w-5" : "h-4 min-w-4",
      className,
    )}
  >
    {children}
  </kbd>
);

/** Pill with a 6px dot: Running (lavender), Done (green), Failed (red). */
export function StatusPill({
  tone,
  children,
}: {
  tone: "running" | "done" | "failed" | "waiting";
  children: ReactNode;
}) {
  const tones = {
    running: "bg-running-bg text-running-fg",
    done: "bg-green-soft text-green",
    failed: "bg-red-soft text-red",
    waiting: "bg-blue/12 text-blue",
  } as const;
  return (
    <span
      className={cx(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full px-2 text-[13px] font-medium",
        tones[tone],
      )}
    >
      {tone === "running" ? (
        <Spinner className="size-2.5 border-[1.5px] opacity-90" />
      ) : (
        <span className="size-1.5 rounded-full bg-current" />
      )}
      {children}
    </span>
  );
}

export { providerLabel, runtimeModeInfo } from "@open-bot/client/labels";

// ── form controls ────────────────────────────────────────────────────────────
/** Text field: a 38px card-filled box with a hairline ring that firms up on focus. */
export const inputClass =
  "h-[38px] w-full min-w-0 rounded-xl bg-card px-3.5 text-[15px] text-ink placeholder:text-ink-40 shadow-[inset_0_0_0_1px_var(--line-strong)] outline-none transition-shadow focus:shadow-[inset_0_0_0_1px_var(--ink-30)]";

export const textareaClass = cx(inputClass, "h-auto min-h-[96px] resize-y py-2 leading-5");

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="pl-3.5 text-[13px] leading-[18px] text-ink-60">{label}</span>
      {children}
      {hint ? <span className="pl-3.5 text-[13px] leading-[18px] text-ink-40">{hint}</span> : null}
    </label>
  );
}

/** Grouped card: rows inset 14px, separated by hairlines, a fine ring around it. */
export function RowCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        "flex flex-col rounded-2xl bg-card px-3.5 shadow-[inset_0_0_0_1px_var(--line-strong)] [&>*+*]:shadow-[inset_0_1px_0_var(--line)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Row({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-14 items-center gap-5 py-3 max-sm:flex-wrap max-sm:gap-y-2">
      <div className="min-w-0 flex-1">
        <div className="text-[15px] leading-[22px]">{title}</div>
        {description ? (
          <div className="mt-0.5 text-[14px] leading-[20px] break-words text-ink-60">
            {description}
          </div>
        ) : null}
      </div>
      {children ? <div className="flex shrink-0 items-center gap-2">{children}</div> : null}
    </div>
  );
}

/** A settings group's name, lined up with the text of the rows below it. */
export const GroupLabel = ({ children }: { children: ReactNode }) => (
  <h3 className="mt-6 mb-2 pr-1 pl-3.5 text-[14px] leading-[20px] text-ink-60 first:mt-0">
    {children}
  </h3>
);

/** Pill tabs: the current one sits on a filled pill. `sm` is the details pane's. */
export function Tabs<T extends string>({
  value,
  onChange,
  options,
  className,
  size = "md",
}: {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<readonly [T, string]>;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <div role="tablist" className={cx("flex items-center gap-0.5", className)}>
      {options.map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className={cx(
            "rounded-full transition-colors duration-100",
            size === "sm" ? "h-[26px] px-2 text-[14px] leading-[20px]" : "h-7 px-3 text-[15px]",
            value === id ? "bg-field text-ink" : "text-ink-60 hover:bg-hover hover:text-ink",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * A section of a full page: a quiet 13px heading inset to line up with
 * the card's rows, an optional small action on the right, and an optional footnote under it.
 */
export function PageSection({
  title,
  action,
  footnote,
  label,
  children,
}: {
  title: ReactNode;
  action?: ReactNode;
  footnote?: ReactNode;
  label?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label ?? (typeof title === "string" ? title : undefined)}
      className="flex flex-col gap-3"
    >
      <div className="flex min-h-6 items-center justify-between gap-3 pr-1 pl-3.5">
        <h2 className="min-w-0 truncate text-[14px] leading-[20px] text-ink-60">{title}</h2>
        {action}
      </div>
      {children}
      {footnote ? (
        <p className="pr-1 pl-3.5 text-[14px] leading-[20px] text-ink-60">{footnote}</p>
      ) : null}
    </section>
  );
}

/** The small text action beside a section heading ("Add", "Connect apps"). */
export const SECTION_ACTION =
  "flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[13px] leading-[18px] text-ink-60 transition-colors hover:bg-hover hover:text-ink";

/** A single-row card inside a form (a switch with its explanation). */
export const FORM_CARD =
  "rounded-2xl bg-card px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--line-strong)]";

/** The details pane's cards: 12px corners, a 1px line. */
export const PANE_CARD = "rounded-xl border border-line bg-card";

/** A details-pane section's name (13px, secondary), with an optional action on the right. */
export function SectionLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2.5 flex min-h-[18px] items-center justify-between gap-1 px-3">
      <h3 className="text-[14px] leading-[20px] text-ink-60">{children}</h3>
      {action}
    </div>
  );
}

// ── overlays ─────────────────────────────────────────────────────────────────
/** Where popovers go: the full-screen element while one is up (only it is painted), or the body. */
export const overlayRoot = (): Element => document.fullscreenElement ?? document.body;

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keeps Tab inside `ref`, focuses it on mount and restores focus on unmount. */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true): void {
  // A field with autoFocus has the focus before the effect runs: what had it is only known here.
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el) return;
    const focused = document.activeElement;
    const previous = (el.contains(focused) ? opener : focused) as HTMLElement | null;
    if (!el.contains(document.activeElement)) {
      const auto = el.querySelector<HTMLElement>("[autofocus], [data-autofocus]");
      (auto ?? el).focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (n) => n.tabIndex >= 0 && n.offsetParent !== null,
      );
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    el.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("keydown", onKey);
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [ref, active, opener]);
}

/** Esc closes the topmost overlay only: one window listener calls the latest registered layer. */
type Layer = "overlay" | "screen";
const escapeStack: Array<{ close: () => void; layer: Layer }> = [];
let escapeListening = false;

/** Back dismisses temporary layers first. Screens have their own history. */
export function topOverlay() {
  const top = escapeStack.at(-1);
  return top?.layer === "overlay" ? top.close : undefined;
}

export function useEscape(onEscape: () => void, active = true, layer: Layer = "overlay"): void {
  const latest = useRef(onEscape);
  useEffect(() => {
    latest.current = onEscape;
  });
  useEffect(() => {
    if (!active) return;
    if (!escapeListening) {
      escapeListening = true;
      window.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        const top = escapeStack.at(-1);
        if (!top) return;
        e.preventDefault();
        top.close();
      });
    }
    const entry = { close: () => latest.current(), layer };
    escapeStack.push(entry);
    return () => {
      const i = escapeStack.lastIndexOf(entry);
      if (i >= 0) escapeStack.splice(i, 1);
    };
  }, [active, layer]);
}

/**
 * A dialog's scrolling body and its footer. While more of the body is below the fold, a hairline
 * sits over the footer, so content doesn't look cut off by the buttons.
 */
function DialogBody({
  bare,
  footer,
  children,
}: {
  bare?: boolean | undefined;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = body.current;
    if (!el || !footer) return;
    const update = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 1);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, [footer]);
  return (
    <>
      <div ref={body} className={cx("min-h-0 flex-1 overflow-y-auto", !bare && "px-6 pb-6")}>
        {children}
      </div>
      {footer ? (
        <div
          className={cx(
            "flex shrink-0 flex-wrap items-center gap-2 px-6 pt-3 pb-5 transition-shadow duration-150",
            more && "shadow-[0_-1px_0_var(--line)]",
          )}
        >
          {footer}
        </div>
      ) : null}
    </>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  footer,
  className,
  bare,
  center,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Form dialogs (Create new Bot): the title sits centered over the content. */
  center?: boolean;
  /** No title bar and no padding: the content provides its own chrome. */
  bare?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  useEscape(onClose);
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex animate-fade-in items-end justify-center bg-overlay sm:items-center sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        tabIndex={-1}
        className={cx(
          "flex max-h-[min(92dvh,calc(100dvh-2*var(--buttons-h)-16px))] w-full animate-sheet-up flex-col overflow-hidden rounded-t-[20px] bg-panel shadow-modal outline-none sm:max-w-[440px] sm:animate-pop-in sm:rounded-[20px]",
          className,
        )}
      >
        {bare ? null : (
          <div
            className={cx(
              "flex h-14 shrink-0 items-center gap-2 pr-4 sm:h-[60px] sm:pt-1",
              center ? "pl-4" : "pl-6",
            )}
          >
            {center ? <span aria-hidden className="size-8 shrink-0" /> : null}
            <h2
              className={cx(
                "min-w-0 flex-1 truncate text-[18px] leading-[26px] font-medium",
                center && "text-center",
              )}
            >
              {title}
            </h2>
            <IconButton label="Close" className="size-8" onClick={onClose}>
              <X className="size-5 [stroke-width:1.5]" />
            </IconButton>
          </div>
        )}
        <DialogBody bare={bare} footer={footer}>
          {children}
        </DialogBody>
      </div>
    </div>,
    overlayRoot(),
  );
}

/**
 * "Are you sure?" in the app's own dialog (never window.confirm). Focus starts on Cancel when
 * something would be lost.
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  tone = "danger",
  busy = false,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  /** `default`: nothing is lost by saying yes, so that button has the focus. */
  tone?: "danger" | "default";
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      title={title}
      onClose={() => !busy && onClose()}
      className="sm:max-w-[400px]"
      footer={
        <>
          <div className="flex-1" />
          <Button
            variant="ghost"
            data-autofocus={tone === "danger" ? true : undefined}
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            variant={tone === "danger" ? "destructive" : "primary"}
            data-autofocus={tone === "default" ? true : undefined}
            loading={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children ? <p className="text-ink-60">{children}</p> : null}
      {error ? <p className="mt-2 text-[14px] text-red">{error}</p> : null}
    </Dialog>
  );
}

export { shortTime, stampTime } from "@open-bot/client/lib/time";

export const isMac = (): boolean => {
  try {
    return (
      window.openBot?.platform === "darwin" ||
      /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    );
  } catch {
    return false;
  }
};

/** A key as this computer's keyboard has it: Ctrl and Alt are ⌃ and ⌥ on a Mac. */
export const keyName = (key: "Ctrl" | "Alt"): string =>
  isMac() ? { Ctrl: "⌃", Alt: "⌥" }[key] : key;

/** "⌘K" on macOS, "Ctrl+K" elsewhere. */
export const shortcut = (key: string): string => (isMac() ? `⌘${key}` : `Ctrl+${key}`);
