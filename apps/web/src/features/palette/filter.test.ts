import { expect, it } from "vite-plus/test";

import { filterPalette } from "./filter.ts";

it("filters across titles, previews and keywords in display order", () => {
  const entries = [
    { title: "Build", preview: "CI test", keywords: "chat" },
    { title: "Test", preview: "CI output" },
    { title: "Search", keywords: "navigation" },
  ];
  expect(filterPalette(entries, "  ci TEST ")).toEqual(entries.slice(0, 2));
  expect(filterPalette(entries, "navigation")).toEqual(entries.slice(2));
  expect(filterPalette(entries, "no match")).toEqual([]);
  expect(filterPalette(entries, "")).toEqual(entries);
});
