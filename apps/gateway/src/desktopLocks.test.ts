import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  CONTROL_MS,
  HOLD_MS,
  MINE,
  refusal,
  releaseBot,
  resetLocks,
  setUserControl,
} from "./desktopLocks.ts";

const name = (id: string) => `Bot ${id}`;
beforeEach(resetLocks);

describe("desktop locks", () => {
  it("lets one bot at a time act on My desktop", () => {
    expect(refusal("a", MINE, name, 0)).toBeNull();
    expect(refusal("a", MINE, name, 1000)).toBeNull(); // the holder keeps going
    expect(refusal("b", MINE, name, 2000)).toMatch(/in use by Bot a/);
    releaseBot("a"); // a's turn ended
    expect(refusal("b", MINE, name, 3000)).toBeNull();
  });

  it("frees My desktop after a minute without actions", () => {
    expect(refusal("a", MINE, name, 0)).toBeNull();
    expect(refusal("b", MINE, name, HOLD_MS - 1)).toMatch(/in use/);
    expect(refusal("b", MINE, name, HOLD_MS + 1)).toBeNull();
  });

  it("pauses bots while the user is in control, on any desktop", () => {
    setUserControl("bot-x", true, 0);
    expect(refusal("bot-x", "bot-x", name, 10)).toMatch(/taken control/);
    expect(refusal("other", "other", name, 10)).toBeNull();
    setUserControl("bot-x", false);
    expect(refusal("bot-x", "bot-x", name, 20)).toBeNull();
  });

  it("lets the pause lapse if the app stops renewing it", () => {
    setUserControl(MINE, true, 0);
    expect(refusal("a", MINE, name, CONTROL_MS - 1)).toMatch(/taken control/);
    expect(refusal("a", MINE, name, CONTROL_MS + 1)).toBeNull();
  });
});
