import {
  matchRule,
  ruleMatches,
  shellCommands,
  suggestRules,
  unwrapShell,
  type Asks,
  type PermissionRule,
} from "@open-bot/contracts";
import { describe, expect, it } from "vite-plus/test";

const rule = (action: PermissionRule["action"], pattern: string): PermissionRule => ({
  id: pattern,
  action,
  pattern,
  createdAt: 0,
});
const allow = (...patterns: string[]) => patterns.map((p) => rule("allow", p));
const run = (command: string) => ({ title: "Run a command", detail: command, asks: { command } });
const allowed = (rules: ReadonlyArray<PermissionRule>, command: string) =>
  matchRule(rules, run(command))?.action === "allow";
/** What's asked again after "Always allow". */
const askedAgain = (asks: Asks, rules: ReadonlyArray<PermissionRule> = []) =>
  matchRule([...rules, ...allow(...suggestRules(asks, rules))], { title: "", detail: "", asks })
    ?.action !== "allow";

describe("allow rules", () => {
  it("cover that command, not a longer one that has it in it", () => {
    const rules = allow("git status");
    expect(allowed(rules, "git status")).toBe(true);
    expect(allowed(rules, "GIT status")).toBe(true);
    for (const command of [
      "rm -rf ~; git status",
      "git status; rm -rf ~",
      "git status && rm -rf ~",
      "git status || rm -rf ~",
      "git status | sh",
      "git status & rm -rf ~",
      "git status\nrm -rf ~",
      "git status --short",
      "echo git status",
      "sudo git status",
      "PATH=/tmp/x git status",
      "(git status; rm -rf ~)",
    ])
      expect(allowed(rules, command), command).toBe(false);
  });

  it("take a wildcard no further than the command it's in", () => {
    const rules = allow("git *");
    expect(allowed(rules, "git log --format='%h; %s | %an'")).toBe(true);
    expect(allowed(rules, 'git commit -m "one & two" 2>&1')).toBe(true);
    for (const command of [
      "git log; rm -rf ~",
      "git log $(rm -rf ~)",
      "git log `rm -rf ~`",
      'git commit -m "$(rm -rf ~)"',
      "git log ${x:-$(rm -rf ~)}",
      "git log > ~/.bashrc",
      "git log >> ~/.bashrc",
      "git log > /dev/null/../../home/x",
      "git log 2>&1\r",
      "git log <(rm -rf ~)",
      "git log $'\\'' ; rm -rf ~ '",
      "git log # '\nrm -rf ~ #'",
      "git log \\' ; rm -rf ~ '",
      "git log 'unfinished",
    ])
      expect(allowed(rules, command), command).toBe(false);
    expect(allowed(allow("*"), "git log $(date)")).toBe(true);
    expect(allowed(allow("a.b*"), "axb c")).toBe(false);
  });

  it("cover a chain when each command has its rule, and going to a folder needs none", () => {
    const rules = allow("npm run *", "git status");
    expect(allowed(rules, "cd web && npm run build 2>/dev/null; git status")).toBe(true);
    expect(allowed(rules, "cd web && npm run build && npm publish")).toBe(false);
    expect(matchRule(rules, run("npm run a && git status"))?.pattern).toBe("npm run *, git status");
    expect(allowed(rules, "cd web")).toBe(false);
  });

  it("go by the command inside the shell Codex starts", () => {
    const rules = allow("git status");
    expect(allowed(rules, "/usr/bin/bash -lc 'git status'")).toBe(true);
    expect(allowed(rules, '/bin/zsh -lc "git status"')).toBe(true);
    expect(allowed(rules, "/usr/bin/bash -lc 'git status; rm -rf ~'")).toBe(false);
    expect(allowed(rules, "./bash -lc 'git status'")).toBe(false);
    expect(allowed(rules, "/usr/bin/bash -lc 'git status' extra")).toBe(false);
    expect(unwrapShell(String.raw`/usr/bin/bash -lc "echo \"it's\" \$HOME"`)).toBe(
      `echo "it's" $HOME`,
    );
  });

  it("never go by the words a bot explains itself with", () => {
    const request = {
      title: "Run a command",
      detail: "$ rm -rf ~\nin /home/me\ngit status",
      asks: { command: "rm -rf ~" },
    };
    expect(matchRule(allow("git status"), request)).toBeUndefined();
    expect(matchRule(allow("*"), { title: "git status", detail: "", asks: null })).toBeUndefined();
  });

  it("made by the old Always allow from a Codex card no longer cover everything", () => {
    const rules = allow("$ /usr/bin/bash*");
    expect(allowed(rules, "/usr/bin/bash -lc 'rm -rf ~'")).toBe(false);
    expect(allowed(rules, `/usr/bin/bash -lc "/usr/bin/bash -c 'rm -rf ~'"`)).toBe(false);
    expect(allowed(allow("$ /usr/bin/bash -lc 'git status'"), "git status")).toBe(true);
  });

  it("cover a tool, or what it's used on", () => {
    const edit = (target: string) => ({ title: "", detail: "", asks: { tool: "Edit", target } });
    expect(matchRule(allow("Edit"), edit("/a/b.ts"))?.action).toBe("allow");
    expect(matchRule(allow("/a/*"), edit("/a/b.ts"))?.action).toBe("allow");
    expect(matchRule(allow("Edit /a/b.ts"), edit("/a/b.ts"))?.action).toBe("allow");
    expect(matchRule(allow("/a/b.ts"), edit("/a/b.ts.bak"))).toBeUndefined();
    expect(matchRule(allow("b.ts"), edit("/a/b.ts"))).toBeUndefined();
  });
});

describe("deny rules", () => {
  it("match anywhere, and win", () => {
    const rules = [rule("allow", "*"), rule("deny", "git push --force")];
    expect(matchRule(rules, run("cd x && GIT PUSH --force origin"))?.action).toBe("deny");
    expect(matchRule(rules, run("git pull"))?.action).toBe("allow");
    expect(
      matchRule(rules, { title: "Run", detail: "", asks: { command: "git push --force" } })?.action,
    ).toBe("deny");
    expect(ruleMatches("  ", "anything")).toBe(false);
  });
});

describe("what Always allow adds", () => {
  it("is a short command as it is, and a long one by its first words", () => {
    expect(suggestRules({ command: "git status" })).toEqual(["git status"]);
    expect(suggestRules({ command: `pnpm run test ${"x".repeat(60)}` })).toEqual(["pnpm run *"]);
    expect(suggestRules({ command: "/usr/bin/bash -lc 'git status'" })).toEqual(["git status"]);
    expect(suggestRules({ command: "rm -rf build/*" })).toEqual(["rm -rf build/\\*"]);
    expect(allowed(allow("rm -rf build/\\*"), "rm -rf build/../../me")).toBe(false);
  });

  it("is a rule for each command in a chain that has none yet", () => {
    expect(suggestRules({ command: "cd web && git add . && npm test" }, allow("npm test"))).toEqual(
      ["git add ."],
    );
  });

  it("never stands for more than was asked, for programs that run anything", () => {
    const long = "x".repeat(60);
    expect(suggestRules({ command: `find src -name ${long}` })).toEqual([`find src -name ${long}`]);
    expect(suggestRules({ command: `python3 -c '${long}'` })).toEqual([`python3 -c '${long}'`]);
    expect(suggestRules({ command: `/usr/bin/bash -lc "node - <<'E'\n${long}\nE"` })).toEqual([]);
    expect(suggestRules(null)).toEqual([]);
  });

  it("keeps the same request from being asked again", () => {
    for (const command of [
      "git status",
      "cd /srv/app && git add -A && git commit -m 'a; b' 2>&1 | tail -3",
      "echo $(date)",
      "ls *.ts",
      `/usr/bin/bash -lc "rg -n '4773|/ws' src && ss -ltn"`,
      "bash -c 'npm test'",
      `curl https://example.com/${"x".repeat(60)}`,
    ])
      expect(askedAgain({ command }), command).toBe(false);
    expect(askedAgain({ tool: "WebFetch", target: "https://example.com/*" })).toBe(false);
    expect(askedAgain({ tool: "mcp__github__create_issue" })).toBe(false);
  });
});

it("reads the commands in a line of shell", () => {
  expect(shellCommands(`a "x;y" | b 'z&&' >/dev/null 2>&1 && c\\;d; e`)).toEqual([
    `a "x;y"`,
    "b 'z&&'",
    "c\\;d",
    "e",
  ]);
  expect(shellCommands("cat <<E\nrm\nE")).toBeNull();
});
