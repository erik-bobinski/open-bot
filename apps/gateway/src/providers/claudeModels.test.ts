import { describe, expect, it } from "vite-plus/test";

import { claudeLabel, claudeModels } from "./claude.ts";

const row = (value: string, resolvedModel: string, displayName: string) => ({
  value,
  resolvedModel,
  displayName,
});

describe("the Claude model list", () => {
  it("offers the exact model behind each of Claude Code's rows, the default first", () => {
    expect(
      claudeModels([
        row("default", "claude-opus-5-6", "Default (recommended)"),
        row("claude-fable-5-2[1m]", "claude-fable-5-2", "Fable"),
        row("opus", "claude-opus-5-6", "Opus"),
        row("sonnet", "claude-sonnet-5-6", "Sonnet"),
      ]),
    ).toEqual([
      { id: "claude-opus-5-6", label: "Claude Opus 5.6", isDefault: true },
      { id: "claude-fable-5-2", label: "Claude Fable 5.2", isDefault: false },
      { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", isDefault: false },
    ]);
  });
  it("names models it hasn't seen before", () => {
    expect(claudeLabel("claude-opus-6")).toBe("Claude Opus 6");
    expect(claudeLabel("claude-novel-7-1")).toBe("Claude Novel 7.1");
    expect(claudeLabel("claude-haiku-4-5-20251001")).toBe("Claude Haiku 4.5");
    expect(claudeModels([row("x", "house-model", "House")])[0]?.label).toBe("House");
  });
});
