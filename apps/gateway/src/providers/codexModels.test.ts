import { describe, expect, it } from "vite-plus/test";

import { codexModels } from "./codex.ts";

const listed = [
  { id: "gpt-6.3-astra", displayName: "GPT-6.3-Astra", isDefault: true },
  { id: "gpt-6.2-sol", displayName: "GPT-6.2-Sol", isDefault: false },
  { id: "old", displayName: "Old", hidden: true },
];
const defaults = (models: ReturnType<typeof codexModels>) =>
  models.filter((m) => m.isDefault).map((m) => m.id);

describe("codexModels", () => {
  it("labels Default with the model the Codex config names, not Codex's built-in default", () => {
    expect(defaults(codexModels(listed, "gpt-6.2-sol"))).toEqual(["gpt-6.2-sol"]);
  });
  it("falls back to Codex's default when the config names none", () => {
    const models = codexModels(listed, undefined);
    expect(defaults(models)).toEqual(["gpt-6.3-astra"]);
    expect(models.map((m) => m.id)).not.toContain("old");
  });
  it("keeps a configured model that the list hides or doesn't have", () => {
    expect(defaults(codexModels(listed, "old"))).toEqual(["old"]);
    expect(codexModels(listed, "gpt-7-preview")[0]).toEqual({
      id: "gpt-7-preview",
      label: "gpt-7-preview",
      isDefault: true,
    });
  });
});
