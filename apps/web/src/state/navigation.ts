import { useActivity } from "@open-bot/client/state/activity";
import { setComputerTarget, useComputerTarget } from "@open-bot/client/state/computer";
import { useGroups } from "@open-bot/client/state/groups";

import { setComputerOpen, useUi, type UiState } from "./ui.ts";

export type Direction = "back" | "forward";

// Keep only destinations. Drafts, layout and temporary dialogs belong to the live UI.
function screen({ view, settings, computerOpen }: UiState) {
  const desktop = computerOpen ? useComputerTarget.getState().desktop : null;
  return { view, settings, computerOpen, desktop };
}
type Screen = ReturnType<typeof screen>;

function sameScreen(a: Screen, b: Screen) {
  // Sections of Settings and tabs of a bot page share one stop.
  if (Boolean(a.settings) !== Boolean(b.settings) || a.computerOpen !== b.computerOpen)
    return false;
  const x = a.view;
  const y = b.view;
  if (x.kind === "thread") return y.kind === "thread" && x.threadId === y.threadId;
  if (x.kind === "bot") return y.kind === "bot" && x.botId === y.botId;
  return y.kind === "home";
}

function available({ view }: Screen) {
  const { ready, bots, threads } = useActivity.getState();
  const { settled, groups } = useGroups.getState();
  if (!ready || !settled) return true;
  if (view.kind === "bot") return Boolean(bots[view.botId]);
  if (view.kind === "thread") return Boolean(threads[view.threadId] || groups[view.threadId]);
  // Home automatically redirects to the latest chat once there is one.
  return !Object.keys(threads).length && !Object.keys(groups).length;
}

/** Keep reloads and copied links on the current chat without adding browser history entries. */
export function trackLinks() {
  return useUi.subscribe((state, previous) => {
    if (state.view !== previous.view || state.computerOpen !== previous.computerOpen)
      syncHash(state);
  });
}

function syncHash({ view, computerOpen }: UiState) {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const thread = view.kind === "thread" ? view.threadId : view.kind === "bot" ? view.back : null;
  if (thread) params.set("thread", thread);
  else params.delete("thread");
  if (computerOpen) params.set("view", "computer");
  else params.delete("view");
  params.delete("token");
  const hash = params.toString();
  const { pathname, search } = window.location;
  try {
    window.history.replaceState(null, "", pathname + search + (hash ? `#${hash}` : ""));
  } catch {
    // Browser limits on URL changes shouldn't interrupt navigation.
  }
}

/** One history per window. Never follow a browser entry to the page before Open Bot. */
export function trackScreens() {
  const back: Screen[] = [];
  const forward: Screen[] = [];
  let restoring = false;
  const stop = useUi.subscribe((state, previous) => {
    if (restoring) return;
    const from = screen(previous);
    const to = screen(state);
    if (sameScreen(from, to)) return;

    // Closing with Esc or × is a step back too. Forward can reopen the same section.
    const last = back.at(-1);
    const closing =
      (from.settings && !to.settings) ||
      (from.computerOpen && !to.computerOpen) ||
      (from.view.kind === "bot" && to.view.kind !== "bot");
    if (closing && (!last || sameScreen(last, to))) {
      back.pop();
      forward.push(from);
    } else {
      if (available(from)) back.push(from);
      if (back.length > 100) back.shift();
      forward.length = 0;
    }
  });

  function go(direction: Direction) {
    const source = direction === "back" ? back : forward;
    const destination = direction === "back" ? forward : back;
    const current = screen(useUi.getState());
    while (source.length) {
      const next = source.pop();
      if (!next || !available(next) || sameScreen(current, next)) continue;
      destination.push(current);
      restoring = true;
      try {
        const { desktop, ...state } = next;
        if (state.computerOpen) setComputerTarget(desktop);
        useUi.setState({ ...state, drawerOpen: false });
      } finally {
        restoring = false;
      }
      return;
    }
    // A #view=computer link can start on the overlay with no previous entry.
    if (direction === "back" && current.computerOpen) setComputerOpen(false);
  }

  return { go, stop };
}
