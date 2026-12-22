import { describe, expect, it } from "vite-plus/test";

import { memoryLine, type ToolItem } from "./transcript.ts";

const tool = (over: Partial<ToolItem>): ToolItem =>
  ({
    type: "tool",
    id: "t",
    at: 0,
    kind: "mcp",
    title: "mcp__open-memory__memory_save",
    input: '{ "fact": "Prefers pnpm", "shared": false }',
    status: "completed",
    output: "Remembered: [abcd1234, 2026-11-22] Prefers pnpm",
    denied: false,
    ...over,
  }) as ToolItem;

describe("memoryLine", () => {
  it("shows saves from Claude and Codex tool names", () => {
    expect(memoryLine(tool({}))).toEqual({ action: "Remembered", text: "Prefers pnpm" });
    expect(memoryLine(tool({ title: "open_memory.memory_save" }))?.text).toBe("Prefers pnpm");
  });
  it("shows updates and forgets", () => {
    expect(
      memoryLine(
        tool({
          title: "mcp__open-memory__memory_update",
          input: '{"id":"abcd","fact":"Uses bun"}',
        }),
      ),
    ).toEqual({ action: "Updated memory", text: "Uses bun" });
    expect(
      memoryLine(
        tool({
          title: "open_memory.memory_forget",
          input: '{"id":"abcd"}',
          output: "Forgot: Prefers pnpm",
        }),
      ),
    ).toEqual({ action: "Forgot", text: "Prefers pnpm" });
  });
  it("ignores reads, failures, running calls and other tools", () => {
    expect(memoryLine(tool({ title: "mcp__open-memory__memory_search" }))).toBeNull();
    expect(memoryLine(tool({ status: "failed" }))).toBeNull();
    expect(memoryLine(tool({ status: "running" }))).toBeNull();
    expect(memoryLine(tool({ title: "mcp__open-computer__computer_click" }))).toBeNull();
  });
});

describe("vault lines", () => {
  const use = (over: Partial<ToolItem>) =>
    tool({
      title: "mcp__open-memory__vault_use",
      input: '{"name":"github_token"}',
      output:
        'Using vault item "GITHUB_TOKEN" (secret). Read each file only inside the command that needs it; never print the value.\nGITHUB_TOKEN file: /run/user/1000/x/GITHUB_TOKEN',
      ...over,
    });
  it("shows every vault use, by the item's real name", () => {
    expect(memoryLine(use({}))).toEqual({ action: "Used vault item", text: "GITHUB_TOKEN" });
    expect(memoryLine(use({ title: "open_memory.vault_use" }))?.text).toBe("GITHUB_TOKEN");
  });
  it("shows nothing for a declined or missing item, or a list", () => {
    expect(memoryLine(use({ status: "failed", output: "The user didn't allow using X." }))).toBe(
      null,
    );
    expect(memoryLine(use({ output: "Nothing in the vault is called x." }))).toBe(null);
    expect(memoryLine(use({ title: "mcp__open-memory__vault_list", output: "- GitHub" }))).toBe(
      null,
    );
  });
});
