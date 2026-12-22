import { expect, it } from "vite-plus/test";

import { messageParts } from "./parts.ts";

it("splits a reply where you'd point at it", () => {
  const reply = [
    "Here's the **plan**",
    "for tomorrow:",
    "",
    "1. Book the [train](https://example.com)",
    "2. Pack",
    "   the blue bag",
    "- [ ] Call home",
    "",
    "```sh",
    "npm test",
    "",
    "npm start",
    "```",
    "---",
    "Sound good?",
  ].join("\n");
  expect(messageParts(reply)).toEqual([
    "Here's the plan for tomorrow:",
    "Book the train",
    "Pack the blue bag",
    "Call home",
    "npm test",
    "npm start",
    "Sound good?",
  ]);
  expect(messageParts("One line.")).toEqual(["One line."]);
  expect(messageParts("  \n")).toEqual([]);
});
