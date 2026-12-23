import type { Avatar } from "@open-bot/contracts";
import { MoreHorizontal } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { BlobAvatar } from "./BlobAvatar.tsx";
import { cx, ICON, IconButton, overlayRoot, useEscape } from "./ui.tsx";

export type MenuEntry =
  | {
      readonly label: string;
      readonly icon?: ComponentType<{ className?: string }>;
      /** A bot's avatar instead of an icon. */
      readonly avatar?: Avatar;
      readonly onSelect: () => void;
      readonly danger?: boolean;
      readonly disabled?: boolean;
      readonly hint?: string;
    }
  | "divider";

export interface MenuAnchor {
  readonly x: number;
  readonly y: number;
  /** Right-align to x (dropdowns from a button on the right side). */
  readonly alignRight?: boolean;
  /** Open upwards from y (menus anchored at the bottom of the window). */
  readonly above?: boolean;
}

/** Popover menu: the only surfaces (with dialogs) that get a shadow. */
export function Menu({
  items,
  anchor,
  onClose,
  label,
}: {
  items: ReadonlyArray<MenuEntry>;
  anchor: MenuAnchor;
  onClose: () => void;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEscape(onClose);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = anchor.alignRight ? anchor.x - width : anchor.x;
    let top = anchor.above ? anchor.y - height : anchor.y;
    left = Math.max(8, Math.min(left, vw - width - 8));
    if (top + height > vh - 8) top = Math.max(8, anchor.y - height);
    top = Math.max(8, top);
    setPos({ left, top });
    el.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus({ preventScroll: true });
  }, [anchor]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") {
      // Also for a shortcut, which may open something else (this menu shows some).
      const shortcut = (e.metaKey || e.ctrlKey) && !["Meta", "Control", "Shift"].includes(e.key);
      if (e.key === "Tab" || shortcut) onClose();
      return;
    }
    e.preventDefault();
    const buttons = [
      ...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? []),
    ];
    if (buttons.length === 0) return;
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? buttons.length - 1
          : e.key === "ArrowDown"
            ? (i + 1) % buttons.length
            : (i - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  return createPortal(
    <div
      // no-drag: in the desktop app a click along the top edge must close it, not move the window.
      className="app-no-drag fixed inset-0 z-[70]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onContextMenu={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div
        ref={ref}
        role="menu"
        aria-label={label}
        onKeyDown={onKeyDown}
        style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
        className="fixed max-h-[min(420px,calc(100vh-16px))] max-w-[320px] min-w-[200px] animate-pop-in overflow-y-auto rounded-2xl bg-elevated p-1.5 shadow-pop"
      >
        {items.map((item, i) =>
          item === "divider" ? (
            <div key={`d${i}`} role="separator" className="mx-2 my-1.5 h-px bg-line-strong" />
          ) : (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
              className={cx(
                "focus-inset flex h-[34px] w-full items-center gap-[7px] rounded-[10px] px-2 text-left text-[15px] leading-[20px] transition-colors duration-100 hover:bg-hover focus-visible:bg-hover disabled:opacity-40",
                item.danger ? "text-red" : "text-ink",
              )}
            >
              {item.avatar ? (
                <BlobAvatar avatar={item.avatar} size={20} state="still" />
              ) : item.icon ? (
                <span className="grid size-4 shrink-0 place-items-center">
                  <item.icon
                    className={cx("size-3.5 [stroke-width:1.6]", !item.danger && "text-ink-60")}
                  />
                </span>
              ) : null}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.hint ? <span className="text-ink-40">{item.hint}</span> : null}
            </button>
          ),
        )}
      </div>
    </div>,
    overlayRoot(),
  );
}

/** ⋯ button that opens a dropdown below itself. */
export function MenuButton({
  items,
  label,
  className,
  children,
}: {
  items: ReadonlyArray<MenuEntry>;
  label: string;
  className?: string;
  children?: ReactNode;
}) {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <IconButton
        ref={trigger}
        label={label}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        active={anchor !== null}
        className={className}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAnchor({ x: r.right, y: r.bottom + 4, alignRight: true });
        }}
      >
        {children ?? <MoreHorizontal className={ICON} />}
      </IconButton>
      {anchor ? (
        <Menu
          items={items}
          anchor={anchor}
          label={label}
          onClose={() => {
            setAnchor(null);
            trigger.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </>
  );
}
