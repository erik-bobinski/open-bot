import { describe, expect, it } from "vite-plus/test";

import { encodeBase64, pastedFiles, validateAttachments } from "./attachments.ts";

describe("attachments", () => {
  it("encodes bytes across chunk boundaries without interior padding", () => {
    const bytes = Uint8Array.from({ length: 100_001 }, (_, index) => index % 251);
    const decoded = Uint8Array.from(atob(encodeBase64(bytes)), (c) => c.charCodeAt(0));
    expect(decoded).toEqual(bytes);
    expect(encodeBase64(new Uint8Array())).toBe("");
  });

  it("accepts the exact size limit and rejects larger files", () => {
    const limit = 25 * 1024 * 1024;
    const valid = { name: "photo.png", size: limit };
    const rejected = { name: "oversized.png", size: limit + 1 };
    expect(validateAttachments(0, [rejected, valid])).toEqual({
      accepted: [valid],
      error: "oversized.png exceeds the 25 MB limit.",
    });
  });

  it("fills remaining slots in order without exceeding ten", () => {
    const first = { name: "notes.md", size: 11 };
    const second = { name: "guide.pdf", size: 10 };
    expect(validateAttachments(9, [first, second])).toEqual({
      accepted: [first],
      error: "Attach up to 10 files per message.",
    });
  });
});

describe("pastedFiles", () => {
  const picture = { name: "image.png" };
  const pdf = { name: "plan.pdf" };
  it("takes files of any kind, and pictures", () => {
    expect(pastedFiles([pdf], "")).toEqual([pdf]);
    expect(pastedFiles([picture], "")).toEqual([picture]);
  });
  it("leaves copied cells as text, though a picture of them comes along", () => {
    expect(pastedFiles([picture], "Total 42")).toEqual([]);
  });
  it("takes files that come with their names as text", () => {
    expect(pastedFiles([pdf], "plan.pdf")).toEqual([pdf]);
  });
});
