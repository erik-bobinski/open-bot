import { matchRule, ruleMatches, suggestRule, type PermissionRule } from "@open-bot/contracts";
import { describe, expect, it } from "vite-plus/test";

const rule = (action: PermissionRule["action"], pattern: string): PermissionRule => ({
  id: pattern,
  action,
  pattern,
  createdAt: 0,
});

describe("permission rules", () => {
  it("matches plain text anywhere, ignoring case", () => {
    expect(ruleMatches("git status", "Run a command\nGIT STATUS --short")).toBe(true);
    expect(ruleMatches("git push", "git status")).toBe(false);
    expect(ruleMatches("  ", "anything")).toBe(false);
  });

  it("treats * as a wildcard and other characters literally", () => {
    expect(ruleMatches("npm run *", "npm run test")).toBe(true);
    expect(ruleMatches("rm -rf *", "rm -rf /tmp/x")).toBe(true);
    expect(ruleMatches("a.b*", "axb c")).toBe(false);
    expect(ruleMatches("a.b*", "a.b c")).toBe(true);
  });

  it("lets a deny rule win over an allow rule", () => {
    const rules = [rule("allow", "git *"), rule("deny", "git push --force")];
    expect(matchRule(rules, "git push --force origin")?.action).toBe("deny");
    expect(matchRule(rules, "git pull")?.action).toBe("allow");
    expect(matchRule(rules, "ls")).toBeUndefined();
  });

  it("suggests the command, or its first two words for long ones", () => {
    expect(suggestRule("git status\n", "Run")).toBe("git status");
    expect(suggestRule(`pnpm run test --filter @open-bot/web ${"x".repeat(40)}`, "Run")).toBe(
      "pnpm run*",
    );
    expect(suggestRule("", "Edit file")).toBe("Edit file");
  });
});
