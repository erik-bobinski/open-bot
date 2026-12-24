import { describe, expect, it } from "vite-plus/test";

import { matches } from "./search.ts";

const marked = (text: string, query: string) =>
  matches(text, query)
    .map((run) => (run.match ? `[${run.text}]` : run.text))
    .join("");

describe("matches", () => {
  it("marks every word, in any case, the longest first", () => {
    expect(marked("The Lamp, lamps and a lamplight", "lamp lamplight")).toBe(
      "The [Lamp], [lamp]s and a [lamplight]",
    );
  });
  it("takes what's typed as it is", () => {
    expect(marked("10% off (today)", "(today) %")).toBe("10[%] off [(today)]");
    expect(marked("a.b axb", ".")).toBe("a[.]b axb");
    expect(marked("nothing", " ")).toBe("nothing");
  });
});
