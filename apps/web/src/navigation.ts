import { topOverlay } from "./components/ui.tsx";
import { trackScreens, type Direction } from "./state/navigation.ts";
import { useConnection } from "@open-bot/client/state/connection";

export function installNavigation() {
  const history = trackScreens();
  const navigate = (direction: Direction) => {
    const { status } = useConnection.getState();
    if (status !== "connected" && status !== "reconnecting") return;
    const dismiss = topOverlay();
    if (dismiss) {
      if (direction === "back") dismiss();
      return;
    }
    history.go(direction);
  };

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
    if (event.type !== "mousedown" && !duplicate) navigate(event.button === 3 ? "back" : "forward");
  };
  window.addEventListener("pointerdown", mouse, true);
  window.addEventListener("mousedown", mouse, true);
  window.addEventListener("mouseup", mouse, true);
  window.addEventListener("auxclick", mouse, true);
}
