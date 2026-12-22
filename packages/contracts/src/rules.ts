import type { PermissionRule } from "./domain.ts";

/**
 * Permission rules: a pattern is
 * matched case-insensitively against what a bot asks to do (the approval's title and detail).
 * Without `*` it matches anywhere in the text; `*` matches anything, e.g. `git push*`.
 */
export const ruleMatches = (pattern: string, text: string): boolean => {
  const p = pattern.trim().toLowerCase();
  if (!p) return false;
  const t = text.toLowerCase();
  if (!p.includes("*")) return t.includes(p);
  const source = p
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(source, "s").test(t);
};

/** The rule that decides a request: a deny rule wins over an allow rule. */
export const matchRule = (
  rules: ReadonlyArray<PermissionRule>,
  text: string,
): PermissionRule | undefined =>
  rules.find((r) => r.action === "deny" && ruleMatches(r.pattern, text)) ??
  rules.find((r) => r.action === "allow" && ruleMatches(r.pattern, text));

/** A rule to offer from an approval: the command's first line, or its first two words + `*`. */
export const suggestRule = (detail: string, title: string): string => {
  const line = (detail.split("\n").find((l) => l.trim()) ?? title).trim();
  if (line.length <= 48) return line;
  const words = line.split(/\s+/).slice(0, 2).join(" ");
  return `${words}*`;
};
