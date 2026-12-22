import { describe, expect, it } from "vite-plus/test";

import {
  fileFromStash,
  fitAttachments,
  MAX_ENTRY_ATTACHMENT_CHARS,
  stashSnippet,
  type StashEntry,
} from "./stash.ts";

const entry = (over: Partial<StashEntry>): StashEntry => ({
  id: "x",
  createdAt: 0,
  text: "",
  files: [],
  droppedNames: [],
  ...over,
});

describe("prompt stash", () => {
  it("turns a stashed image back into the same bytes without fetch", async () => {
    const bytes = new Uint8Array([137, 80, 78, 71, 0, 255, 10]);
    const dataUrl = `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
    const file = await fileFromStash({ name: "shot.png", mimeType: "image/png", dataUrl });
    expect(file.name).toBe("shot.png");
    expect(file.type).toBe("image/png");
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([...bytes]);
    await expect(
      fileFromStash({ name: "bad", mimeType: "", dataUrl: "not a data url" }),
    ).rejects.toThrow();
  });

  it("keeps attachments in order until the budget runs out", () => {
    const big = "x".repeat(MAX_ENTRY_ATTACHMENT_CHARS - 10);
    const { kept, droppedNames } = fitAttachments([
      { name: "a.png", mimeType: "image/png", dataUrl: big },
      { name: "b.png", mimeType: "image/png", dataUrl: "y".repeat(20) },
      { name: "c.txt", mimeType: "text/plain", dataUrl: "z".repeat(5) },
    ]);
    expect(kept.map((f) => f.name)).toEqual(["a.png", "c.txt"]);
    expect(droppedNames).toEqual(["b.png"]);
  });
  it("snippets text, collapsing whitespace and truncating", () => {
    expect(stashSnippet(entry({ text: "  hello\n\n world  " }))).toBe("hello world");
    expect(stashSnippet(entry({ text: "a".repeat(200) })).length).toBe(90);
  });
  it("describes attachment-only entries", () => {
    expect(stashSnippet(entry({}))).toBe("(empty)");
    expect(
      stashSnippet(entry({ files: [{ name: "a", mimeType: "image/png", dataUrl: "" }] })),
    ).toBe("(1 attachment)");
    expect(stashSnippet(entry({ droppedNames: ["a", "b"] }))).toBe("(2 attachments)");
  });
});
