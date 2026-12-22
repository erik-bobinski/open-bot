import { Fragment, type ReactNode } from "react";

import { Dialog, isMac, Kbd, Row, RowCard } from "../../components/ui.tsx";
import { setShortcutsOpen, useUi } from "../../state/ui.ts";

/** One shortcut: its name, an optional quiet hint, and one or more key combinations. */
interface Shortcut {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly keys: ReadonlyArray<ReadonlyArray<string>>;
  /** Between the combinations: "/" for a pair (previous / next), "or" for alternatives. */
  readonly join?: "/" | "or";
}

function groups(): ReadonlyArray<{ title: string; items: ReadonlyArray<Shortcut> }> {
  const mac = isMac();
  const mod = mac ? "⌘" : "Ctrl";
  const alt = mac ? "⌥" : "Alt";
  const ctrl = mac ? "⌃" : "Ctrl";
  return [
    {
      title: "Essentials",
      items: [
        { label: "Search", keys: [[mod, "K"]] },
        { label: "New bot", keys: [[mod, "N"]] },
        { label: "New group chat", keys: [[mod, "Shift", window.openBot ? "N" : "G"]] },
        {
          label: "Send",
          hint: (
            <>
              <Keys keys={["Shift", "Enter"]} /> for new line
            </>
          ),
          keys: [["Enter"]],
        },
        { label: "Go to chat", keys: [[mod, "1–9"]] },
        { label: "Compact sidebar", keys: [[mod, "B"]] },
        { label: "Settings", keys: [[mod, ","]] },
        { label: "Keyboard shortcuts", keys: [[mod, "/"]] },
      ],
    },
    {
      title: "Chat",
      items: [
        { label: "Focus chat", keys: [[mod, "I"]] },
        { label: "Stash prompt", hint: "Or bring the latest back", keys: [[mod, "S"]] },
      ],
    },
    {
      title: "Navigation",
      items: [
        {
          label: "Previous / next chat",
          keys: [
            [alt, "↑"],
            [alt, "↓"],
          ],
          join: "/",
        },
      ],
    },
    {
      title: "Panels",
      items: [
        {
          label: "Details",
          keys: [
            [mod, "."],
            [mod, "Shift", "I"],
          ],
          join: "or",
        },
      ],
    },
    {
      title: "Computer",
      items: [
        { label: "Release control", keys: [[ctrl, alt, "Esc"]] },
        { label: "Close a dialog or the computer", keys: [["Esc"]] },
      ],
    },
  ];
}

function Keys({ keys, size = "sm" }: { keys: ReadonlyArray<string>; size?: "sm" | "md" }) {
  return (
    <span className="inline-flex items-center gap-0.5 align-middle">
      {keys.map((k) => (
        <Kbd key={k} size={size}>
          {k}
        </Kbd>
      ))}
    </span>
  );
}

function Combos({ item }: { item: Shortcut }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {item.keys.map((combo, i) => (
        <Fragment key={combo.join("+")}>
          {i > 0 ? (
            <span className="text-[12px] leading-4 text-ink-40">{item.join ?? "or"}</span>
          ) : null}
          <Keys keys={combo} size="md" />
        </Fragment>
      ))}
    </span>
  );
}

/** Settings › About: the same list, as rows. */
export function ShortcutRows() {
  return (
    <RowCard>
      {groups()
        .flatMap((g) => g.items)
        .map((item) => (
          <Row key={item.label} title={item.label} description={item.hint}>
            <Combos item={item} />
          </Row>
        ))}
    </RowCard>
  );
}

/** Keyboard shortcuts sheet: two columns of grouped rows, keys as chips. */
function ShortcutSheet() {
  const all = groups();
  const columns = [all.slice(0, 2), all.slice(2)];
  return (
    <div className="grid gap-x-12 gap-y-5 sm:grid-cols-2">
      {columns.map((column, i) => (
        <div key={i} className="flex flex-col gap-5">
          {column.map((group) => (
            <section key={group.title} aria-label={group.title}>
              <h3 className="pb-1 text-[14px] leading-[20px] font-medium text-ink-60">
                {group.title}
              </h3>
              <ul>
                {group.items.map((item) => (
                  <li
                    key={item.label}
                    className="flex min-h-[34px] items-center gap-3 border-b border-line py-1.5 last:border-b-0"
                  >
                    <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 text-[15px] leading-[22px]">
                      {item.label}
                      {item.hint ? (
                        <span className="inline-flex items-center gap-1 text-[14px] leading-[20px] text-ink-40">
                          {item.hint}
                        </span>
                      ) : null}
                    </span>
                    <Combos item={item} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ))}
    </div>
  );
}

export function ShortcutsHost() {
  return useUi((s) => s.shortcutsOpen) ? (
    <Dialog
      title="Keyboard shortcuts"
      onClose={() => setShortcutsOpen(false)}
      className="bg-elevated sm:max-w-[900px]"
    >
      <ShortcutSheet />
    </Dialog>
  ) : null;
}
