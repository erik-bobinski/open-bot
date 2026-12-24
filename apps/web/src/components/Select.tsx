import { Check, ChevronDown } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

import { cx, overlayRoot, useEscape } from "./ui.tsx";

export interface SelectOption<T extends string = string> {
  readonly value: T;
  readonly label: string;
  /** Quiet text after the label ("Unavailable"). */
  readonly detail?: string | undefined;
  /** What picking it means: a line of its own under the label. */
  readonly about?: string | undefined;
  readonly disabled?: boolean | undefined;
}
export interface SelectGroup<T extends string = string> {
  readonly label: string;
  readonly options: ReadonlyArray<SelectOption<T>>;
}
type Entry<T extends string> = SelectOption<T> | SelectGroup<T>;

const isGroup = <T extends string>(entry: Entry<T>): entry is SelectGroup<T> => "options" in entry;

/**
 * A dropdown drawn by the app, never the OS: a native <select>'s open list ignores the theme on
 * Windows (white with pale text, or square with a blue highlight). `chip` is the small one beside a
 * settings row, `bar` the round one on the computer view's dark bar; otherwise it's a form field.
 * Keyboard as in a native select: arrows, Home/End, typing a name, Enter or Space, Esc.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  placeholder,
  variant = "field",
  disabled,
  className,
}: {
  value: T | "";
  options: ReadonlyArray<Entry<T>>;
  onChange: (value: T) => void;
  /** Accessible name when no <Field> labels it. */
  label?: string | undefined;
  /** Shown when `value` matches no option. */
  placeholder?: string | undefined;
  variant?: "field" | "chip" | "bar" | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const flat = useMemo(() => options.flatMap((o) => (isGroup(o) ? o.options : [o])), [options]);
  const selected = flat.findIndex((o) => o.value === value);
  const [active, setActive] = useState(-1);
  const typed = useRef({ text: "", at: -Infinity });

  const show = () => {
    if (disabled) return;
    // Its keys drive the list, and not every browser focuses a clicked button.
    trigger.current?.focus({ preventScroll: true });
    setActive(selected >= 0 ? selected : flat.findIndex((o) => !o.disabled));
    setOpen(true);
  };
  const close = () => setOpen(false);
  const pick = (option: SelectOption<T> | undefined) => {
    if (!option || option.disabled) return;
    close();
    if (option.value !== value) onChange(option.value);
  };
  /** The next option that can be picked from `from`, stepping by `by`. */
  const step = (from: number, by: 1 | -1) => {
    for (let i = from + by; i >= 0 && i < flat.length; i += by) if (!flat[i]?.disabled) return i;
    return from;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.ctrlKey || e.metaKey) return;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        show();
      }
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        setActive((i) => step(i, 1));
        break;
      case "ArrowUp":
        setActive((i) => step(i, -1));
        break;
      case "Home":
        setActive(step(-1, 1));
        break;
      case "End":
        setActive(step(flat.length, -1));
        break;
      case "Enter":
      case " ":
        // Mid-word, a space belongs to what's being typed ("Opus 5").
        if (e.key === "Enter" || e.timeStamp - typed.current.at > 700) {
          pick(flat[active]);
          break;
        }
        search(" ", e.timeStamp);
        break;
      case "Tab":
        close();
        return;
      default:
        if (e.key.length !== 1 || e.altKey) return;
        search(e.key, e.timeStamp);
    }
    e.preventDefault();
  };
  const search = (key: string, now: number) => {
    const text = (now - typed.current.at > 700 ? "" : typed.current.text) + key.toLowerCase();
    typed.current = { text, at: now };
    const found = flat.findIndex((o) => !o.disabled && o.label.toLowerCase().includes(text));
    const starts = flat.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(text));
    if (starts >= 0 || found >= 0) setActive(starts >= 0 ? starts : found);
  };

  const shown = flat[selected];
  return (
    <>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        aria-label={label ? `${label}: ${shown?.label ?? placeholder ?? "none"}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={onKeyDown}
        className={cx(
          "inline-flex min-w-0 items-center justify-between gap-2 text-left outline-none disabled:opacity-40",
          variant === "field" &&
            "h-[38px] w-full rounded-xl bg-card pr-3 pl-3.5 text-[15px] text-ink shadow-[inset_0_0_0_1px_var(--line-strong)] transition-shadow focus-visible:shadow-[inset_0_0_0_1px_var(--ink-30)]",
          variant === "field" && open && "shadow-[inset_0_0_0_1px_var(--ink-30)]",
          variant === "chip" &&
            "h-8 max-w-full rounded-lg pr-2 pl-2.5 text-[14px] text-ink shadow-[inset_0_0_0_1px_var(--line-strong)] transition-colors hover:bg-hover focus-visible:shadow-[inset_0_0_0_1px_var(--ink-30)]",
          variant === "chip" && open && "bg-hover",
          variant === "bar" &&
            "h-9 max-w-[280px] rounded-full bg-white/10 pr-2.5 pl-3 text-[14px] text-white/85 transition-colors hover:bg-white/15 focus-visible:bg-white/15",
          variant === "bar" && open && "bg-white/15",
          className,
        )}
      >
        <span className={cx("min-w-0 truncate", !shown && variant !== "chip" && "text-ink-40")}>
          {shown?.label ?? placeholder ?? ""}
        </span>
        <ChevronDown
          aria-hidden
          className={cx(
            "size-3.5 shrink-0 [stroke-width:1.75]",
            variant === "field" ? "text-ink-40" : "opacity-70",
          )}
        />
      </button>
      {open ? (
        <Listbox
          id={id}
          anchor={trigger}
          entries={options}
          value={value}
          active={active}
          dark={variant === "bar"}
          label={label}
          onActive={setActive}
          onPick={pick}
          onClose={close}
        />
      ) : null}
    </>
  );
}

const GAP = 4;
const EDGE = 8;

function Listbox<T extends string>({
  id,
  anchor,
  entries,
  value,
  active,
  dark,
  label,
  onActive,
  onPick,
  onClose,
}: {
  id: string;
  anchor: { readonly current: HTMLButtonElement | null };
  entries: ReadonlyArray<Entry<T>>;
  value: string;
  active: number;
  dark: boolean;
  label: string | undefined;
  onActive: (index: number) => void;
  onPick: (option: SelectOption<T>) => void;
  onClose: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{
    left: number;
    top: number;
    minWidth: number;
    maxHeight: number;
  } | null>(null);
  useEscape(onClose);

  useLayoutEffect(() => {
    const place = () => {
      const from = anchor.current?.getBoundingClientRect();
      const el = list.current;
      if (!from || !el) return;
      const width = Math.max(from.width, el.offsetWidth);
      const below = window.innerHeight - from.bottom - GAP - EDGE;
      const above = from.top - GAP - EDGE;
      const wanted = Math.min(el.scrollHeight, 360);
      const down = below >= wanted || below >= above;
      const maxHeight = Math.min(360, down ? below : above);
      setPos({
        // Fields line up with the box; a chip's list hangs from its right edge.
        left: Math.max(
          EDGE,
          Math.min(
            from.left + width > window.innerWidth - EDGE ? from.right - width : from.left,
            window.innerWidth - width - EDGE,
          ),
        ),
        top: down ? from.bottom + GAP : from.top - GAP - Math.min(wanted, maxHeight),
        minWidth: from.width,
        maxHeight,
      });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

  // Keep the highlighted row in view (arrow keys, typing a name).
  useEffect(() => {
    if (pos) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [id, active, pos]);

  let index = -1;
  const row = (option: SelectOption<T>) => {
    const i = ++index;
    return (
      <div
        key={option.value}
        id={`${id}-${i}`}
        role="option"
        aria-selected={option.value === value}
        aria-disabled={option.disabled || undefined}
        onPointerMove={() => !option.disabled && active !== i && onActive(i)}
        onClick={() => onPick(option)}
        className={cx(
          "flex min-h-[34px] cursor-pointer items-center gap-2 rounded-[10px] px-2 py-1 text-[15px] leading-[20px] text-ink",
          option.disabled && "cursor-default opacity-40",
          i === active && !option.disabled && "bg-hover",
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate">{option.label}</span>
          {option.about ? (
            <span className="block text-[13.5px] leading-[18px] text-ink-60">{option.about}</span>
          ) : null}
        </span>
        {option.detail ? <span className="shrink-0 text-ink-40">{option.detail}</span> : null}
        <Check
          aria-hidden
          className={cx("size-3.5 shrink-0", option.value !== value && "invisible")}
        />
      </div>
    );
  };

  return createPortal(
    <div
      className={cx("app-no-drag fixed inset-0 z-[70]", dark && "theme-dark")}
      // Focus stays on the trigger, so its keys keep working (and a dialog keeps its focus).
      onMouseDown={(e) => {
        e.preventDefault();
        if (e.target === e.currentTarget) onClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={list}
        id={`${id}-list`}
        role="listbox"
        aria-label={label}
        style={pos ?? { left: -9999, top: -9999 }}
        className="fixed max-w-[min(420px,calc(100vw-16px))] min-w-[160px] animate-pop-in overflow-y-auto overscroll-contain rounded-2xl bg-elevated p-1.5 shadow-pop"
      >
        {entries.map((entry, i) =>
          isGroup(entry) ? (
            <div key={`g${i}`} role="group" aria-label={entry.label}>
              {i > 0 ? <div className="mx-2 my-1.5 h-px bg-line-strong" /> : null}
              <div className="px-2 pt-1 pb-0.5 text-[13px] leading-[19px] text-ink-40">
                {entry.label}
              </div>
              {entry.options.map(row)}
            </div>
          ) : (
            row(entry)
          ),
        )}
      </div>
    </div>,
    overlayRoot(),
  );
}
