import { describe, expect, it } from "vite-plus/test";

import { markdownPreview } from "./preview.ts";

describe("markdownPreview", () => {
  it("keeps the first line of prose and strips inline Markdown", () => {
    expect(
      markdownPreview("# Try **the** `command` [here](https://example.com)\nMore details"),
    ).toBe("Try the command here");
  });

  it("skips fenced code and falls back to Code for clipped code-only previews", () => {
    expect(markdownPreview("```bash\necho hi\n```\n\nA short explanation")).toBe(
      "A short explanation",
    );
    expect(markdownPreview("```bash\necho hi")).toBe("Code");
    expect(markdownPreview("~~~\necho hi\n~~~")).toBe("Code");
    expect(markdownPreview("```bash echo hi ``` A short explanation")).toBe("A short explanation");
    expect(markdownPreview("Use `command")).toBe("Use command");
  });

  it("preserves attachment-only gateway previews", () => {
    expect(markdownPreview("Image: sample.png")).toBe("Image: sample.png");
    expect(markdownPreview("")).toBe("");
  });
});
