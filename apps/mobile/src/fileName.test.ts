import { describe, expect, it } from "vite-plus/test";

import { safeFileName } from "./fileName.ts";

describe("safeFileName", () => {
  it("keeps ordinary names", () => {
    expect(safeFileName("Rechnung März 2026.pdf")).toBe("Rechnung März 2026.pdf");
  });

  it("never leaves the folder it's saved in", () => {
    expect(safeFileName("../../Library/x.plist")).toBe("Library-x.plist");
    expect(safeFileName("a/b\\c:d.txt")).toBe("a-b-c-d.txt");
    expect(safeFileName("..")).toBe("file");
    expect(safeFileName("")).toBe("file");
  });

  it("shortens a long name but keeps its type", () => {
    const name = safeFileName(`${"x".repeat(300)}.pdf`);
    expect(name).toHaveLength(120);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});
