import { topOverlay } from "./components/ui.tsx";
import { trackLinks, trackScreens, type Direction } from "./state/navigation.ts";
import { useConnection } from "@open-bot/client/state/connection";

/** Electron can report a release twice, in either order. Pair only opposite sources,
 * so two quick presses from the same device still move twice. */
export function navigationInput(go: (direction: Direction) => void) {
  type Source = "mouse" | "command";
  let last: { direction: Direction; source: Source; at: number } | undefined;
  return (direction: Direction, source: Source) => {
    const at = performance.now();
    if (last && last.direction === direction && last.source !== source && at - last.at < 150) {
      last = undefined;
      return;
    }
    last = { direction, source, at };
    go(direction);
  };
}

export function installNavigation() {
  trackLinks();
  // Outside Electron, the browser owns Back and Forward.
  if (!window.openBot) return;

  const history = trackScreens();
  const navigate = navigationInput((direction) => {
    const { status } = useConnection.getState();
    if (status !== "connected" && status !== "reconnecting") return;
    const dismiss = topOverlay();
    if (dismiss) {
      if (direction === "back") dismiss();
      return;
    }
    history.go(direction);
  });
  window.openBot.onNavigate?.((direction) => navigate(direction, "command"));

  // Chromium can navigate away on release, even at the start of our history.
  // A side press mustn't start a drag or dismiss a dialog on its way down.
  let released: number | null = null;
  const mouse = (event: MouseEvent) => {
    if (event.button !== 3 && event.button !== 4) return;
    event.stopPropagation();
    if (event.type === "pointerdown") return;
    event.preventDefault();
    // Some targets disappear on mouseup, so auxclick isn't guaranteed to follow.
    const duplicate = event.type === "auxclick" && released === event.button;
    released = event.type === "mouseup" ? event.button : null;
    if (event.type !== "mousedown" && !duplicate)
      navigate(event.button === 3 ? "back" : "forward", "mouse");
  };
  window.addEventListener("pointerdown", mouse, true);
  window.addEventListener("mousedown", mouse, true);
  window.addEventListener("mouseup", mouse, true);
  window.addEventListener("auxclick", mouse, true);
}
