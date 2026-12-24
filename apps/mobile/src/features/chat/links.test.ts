import { expect, it } from "vite-plus/test";

import { linkParts } from "./links.ts";

const links = (text: string) => linkParts(text).flatMap((part) => part.url ?? []);

it("finds addresses in what someone typed", () => {
  expect(linkParts("See https://example.com/a?b=1, please")).toEqual([
    { text: "See " },
    { text: "https://example.com/a?b=1", url: "https://example.com/a?b=1" },
    { text: ", please" },
  ]);
  expect(links("www.example.com.")).toEqual(["https://www.example.com"]);
  expect(links("(https://example.com/a_(b)) and [https://example.com].")).toEqual([
    "https://example.com/a_(b)",
    "https://example.com",
  ]);
  expect(links("no links here, not even 3.5 or e.g. this")).toEqual([]);
});

it("keeps every character", () => {
  for (const text of ["", "hi", "a https://example.com/x). b www.example.org!"])
    expect(
      linkParts(text)
        .map((part) => part.text)
        .join(""),
    ).toBe(text);
});
