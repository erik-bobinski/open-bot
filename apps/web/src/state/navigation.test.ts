import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { trackLinks, trackScreens } from "./navigation.ts";
import {
  closeSettings,
  currentThreadId,
  openBotPage,
  openSettings,
  openThread,
  setBotPageTab,
  setComputerOpen,
  setDetailsTab,
  useUi,
} from "./ui.ts";

describe("screen history", () => {
  const replaceState = vi.fn();
  let history: ReturnType<typeof trackScreens>;
  beforeEach(() => {
    vi.stubGlobal("window", {
      location: { pathname: "/", search: "?q", hash: "#token=temporary&other=1" },
      history: { replaceState },
    });
    useUi.setState(useUi.getInitialState());
    openThread("first");
    history = trackScreens();
    return trackLinks();
  });
  afterEach(() => {
    history.stop();
    vi.unstubAllGlobals();
  });

  it("steps once per chat and drops the forward branch on a new visit", () => {
    openThread("second");
    openThread("second");
    setDetailsTab("library");
    history.go("back");
    expect(currentThreadId()).toBe("first");
    expect(useUi.getState().detailsTab).toBe("library");
    history.go("back");
    expect(currentThreadId()).toBe("first");
    history.go("forward");
    expect(currentThreadId()).toBe("second");
    history.go("back");
    openThread("third");
    history.go("forward");
    expect(currentThreadId()).toBe("third");
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/?q#other=1&thread=third");
  });

  it("remembers a bot's tab and the Settings section without extra steps", () => {
    openBotPage("bot");
    setBotPageTab("knowledge");
    openSettings();
    openSettings("about");
    closeSettings();
    history.go("back");
    expect(currentThreadId()).toBe("first");
    history.go("forward");
    expect(useUi.getState().view).toEqual({
      kind: "bot",
      botId: "bot",
      tab: "knowledge",
      back: "first",
    });
    history.go("forward");
    expect(useUi.getState().settings).toBe("about");
    history.go("back");
    expect(useUi.getState().settings).toBeNull();
  });

  it("can close and reopen a direct link to the computer", () => {
    history.stop();
    setComputerOpen(true);
    history = trackScreens();
    history.go("back");
    expect(useUi.getState().computerOpen).toBe(false);
    history.go("forward");
    expect(useUi.getState().computerOpen).toBe(true);
    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      "",
      "/?q#other=1&thread=first&view=computer",
    );
  });
});
