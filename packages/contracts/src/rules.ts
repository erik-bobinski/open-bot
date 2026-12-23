import type { PermissionRule } from "./domain.ts";

/**
 * Permission rules (Settings → Permissions). The two kinds match differently, each on its safe side:
 *
 * - `deny` matches anywhere in the request.
 * - `allow` has to cover all of what the bot asks for: the whole command, and when commands are
 *   chained, every one of them. `git status` allows neither `git status; rm -rf ~` nor
 *   `git status --short`.
 *
 * `*` stands for anything (`npm run *`), `\*` for a star. Case doesn't matter.
 */

/**
 * What a bot wants to do, for allow rules to go by. Never the words a bot explains itself with, and
 * never cut short: a rule would approve what it can't see.
 */
export type Asks =
  | { readonly command: string }
  | {
      readonly tool: string;
      /** What it's used on, in full: a file, an address. */
      readonly target?: string;
    };

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wildcards = (pattern: string) =>
  pattern
    .split(/(\\\*|\*)/)
    .map((part) => (part === "*" ? ".*" : part === "\\*" ? "\\*" : escaped(part)))
    .join("");

/** Whether a pattern is anywhere in the text. */
export const ruleMatches = (pattern: string, text: string): boolean => {
  const p = pattern.trim();
  return p !== "" && new RegExp(wildcards(p), "is").test(text);
};

/** Whether a pattern is all of the text. */
const coversText = (pattern: string, text: string): boolean =>
  new RegExp(`^${wildcards(pattern)}$`, "is").test(text);

/** Without the blanks a shell skips. A carriage return isn't one: it's part of a word. */
const trimmed = (line: string) => line.replace(/^[ \t\n]+|[ \t\n]+$/g, "");

const SHELL = /^(?:\S*\/)?(?:ba|z|da|k)?sh(?=\s|\*|$)/;
/** The system's shell, not a `./bash` a bot has put somewhere. */
const SHELL_RUNS =
  /^(?:\/(?:usr\/|usr\/local\/|opt\/homebrew\/|run\/current-system\/sw\/|nix\/store\/[\w.-]+\/)?bin\/)?(?:ba|z|da|k)?sh\s+-l?c\s+/;

/** Codex runs everything as `/usr/bin/bash -lc "…"`. Gives back what's in the quotes. */
export const unwrapShell = (command: string): string => {
  const start = SHELL_RUNS.exec(command);
  if (!start) return command;
  let inner = "";
  let quote = "";
  for (let i = start[0].length; i < command.length; i++) {
    const c = command[i]!;
    const next = command[i + 1];
    if (quote === "'") {
      if (c === "'") quote = "";
      else inner += c;
    } else if (c === "\\" && next && (quote ? '\\"$`'.includes(next) : next !== "\n")) {
      inner += next;
      i++;
    } else if (c === "`" || c === "$") {
      return command; // Filled in by the shell outside, so what will run isn't known.
    } else if (quote) {
      if (c === quote) quote = "";
      else inner += c;
    } else if (c === "'" || c === '"') {
      quote = c;
    } else if (/[\w@%+=:,./-]/.test(c)) {
      inner += c;
    } else {
      return command; // More than one word.
    }
  }
  return quote ? command : inner;
};

/** Output thrown away, or one stream into the other: nothing a rule needs to know of. */
const HARMLESS_REDIRECT =
  /(?:(?:\d|&)?>>?|<) ?\/dev\/null(?=[ \t\n;|&]|$)|\d?>&\d(?=[ \t\n;|&]|$)/y;

/**
 * The commands in a line of shell: `a && b | c` is three. Null when there may be more in it than can
 * be told apart by reading: `$(…)`, a file written to, a script in a heredoc.
 */
export const shellCommands = (line: string): ReadonlyArray<string> | null => {
  const commands: string[] = [];
  let command = "";
  let quote = "";
  const done = () => {
    if (trimmed(command)) commands.push(trimmed(command));
    command = "";
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    const next = line[i + 1];
    if (quote === "'") {
      if (c === "'") quote = "";
      command += c;
      continue;
    }
    if (c === "\\") {
      if (next === undefined) return null;
      if (next !== "\n") command += c + next;
      i++;
      continue;
    }
    if (c === "`") return null;
    if (c === "$") {
      if (next === "(" || (next === "'" && !quote)) return null;
      if (next === "{" && !/^\$\{\w+\}/.test(line.slice(i, i + 80))) return null;
    }
    if (quote) {
      if (c === quote) quote = "";
      command += c;
      continue;
    }
    const wordStart = command === "" || /[ \t]$/.test(command);
    if (c === ">" || c === "<" || c === "&" || (wordStart && /\d/.test(c))) {
      HARMLESS_REDIRECT.lastIndex = i;
      const redirect = HARMLESS_REDIRECT.exec(line);
      if (redirect) {
        i += redirect[0].length - 1;
        continue;
      }
    }
    if ("<>()".includes(c) || (c === "#" && wordStart)) return null;
    if (";|&\n".includes(c)) {
      done();
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    command += c;
  }
  if (quote) return null;
  done();
  return commands;
};

/** Going to a folder does nothing by itself, and most chains start with it. */
const isJustCd = (command: string) => /^cd( [^*]*)?$/.test(command);

/**
 * An allow rule's pattern. "Always allow" used to make them from the card's text, as in
 * `$ /usr/bin/bash*` for a long Codex command: that was every command there is, so it's none now.
 */
const allowPattern = (pattern: string): string | null => {
  const p = pattern.trim();
  if (!p.startsWith("$ ")) return p || null;
  const command = unwrapShell(p.slice(2).trim());
  return command && !SHELL.test(command) ? command : null;
};

/** The allow rules it takes to cover a request, or null when they don't. */
const allowedBy = (
  rules: ReadonlyArray<PermissionRule>,
  asks: Asks,
): ReadonlyArray<PermissionRule> | null => {
  const allow = rules.flatMap((rule) => {
    const pattern = rule.action === "allow" ? allowPattern(rule.pattern) : null;
    return pattern ? [{ rule, pattern }] : [];
  });
  const ruleFor = (text: string) => {
    const found = allow.find((r) => coversText(r.pattern, text));
    return found && [found.rule];
  };
  if (!("command" in asks)) {
    const { tool, target } = asks;
    const names = target ? [tool, `${tool} ${target}`, target] : [tool];
    return names.map(ruleFor).find(Boolean) ?? null;
  }
  const line = trimmed(unwrapShell(asks.command));
  const whole = allow.find(
    (r) => r.pattern.replaceAll("\\*", "*") === line || /^\*+$/.test(r.pattern),
  );
  if (whole) return [whole.rule];
  const commands = shellCommands(line);
  if (!commands?.length) return null;
  const needed = commands
    .filter((c) => !isJustCd(c))
    .map((c) => (unwrapShell(c) === c ? ruleFor(c) : allowedBy(rules, { command: c })));
  // Only `cd`s: nothing a rule was made for.
  if (!needed.length || needed.some((found) => !found)) return null;
  return [...new Set(needed.flatMap((found) => found ?? []))];
};

/** What decides a request without asking: a deny rule, or else the allow rules that cover it. */
export const matchRule = (
  rules: ReadonlyArray<PermissionRule>,
  request: { readonly title: string; readonly detail: string; readonly asks: Asks | null },
): Pick<PermissionRule, "action" | "pattern"> | undefined => {
  const { title, detail, asks } = request;
  const text = [title, detail, asks && "command" in asks ? unwrapShell(asks.command) : ""];
  const deny = rules.find((r) => r.action === "deny" && ruleMatches(r.pattern, text.join("\n")));
  if (deny) return deny;
  const allow = asks && allowedBy(rules, asks);
  return allow ? { action: "allow", pattern: allow.map((r) => r.pattern).join(", ") } : undefined;
};

/** Programs that do whatever their arguments say, so `find src*` is no smaller than `*`. */
const DOES_ANYTHING = new Set(
  "ash bash bun chmod chown curl dash dd deno docker doas env eval exec fd find ksh mv nice node nohup perl php podman python python3 rm rsync ruby scp sh source ssh sudo tee time timeout watch wget xargs zsh".split(
    " ",
  ),
);
/** The longest command offered as it is. */
const MAX_WHOLE = 200;
/** Up to here a command is offered as it is, though its first two words would do. */
const SHORT = 48;

const ruleForCommand = (command: string): string | null => {
  const [program = "", verb = ""] = command.split(/\s+/);
  const wide =
    command.length > SHORT &&
    /^[\w.-]+$/.test(program) &&
    !DOES_ANYTHING.has(program) &&
    /^[a-z][a-z:-]*$/.test(verb);
  if (wide) return `${program} ${verb} *`;
  return command.length <= MAX_WHOLE ? command.replaceAll("*", "\\*") : null;
};

/** A rule for each command in a line that has none yet; null for one that can't have any. */
const rulesForLine = (
  line: string,
  rules: ReadonlyArray<PermissionRule>,
): ReadonlyArray<string | null> => {
  const commands = shellCommands(line);
  if (!commands)
    return [line.length <= MAX_WHOLE && !line.includes("\n") ? line.replaceAll("*", "\\*") : null];
  return commands
    .filter((c) => !isJustCd(c) && !allowedBy(rules, { command: c }))
    .flatMap((c) => {
      const inner = unwrapShell(c);
      return inner === c ? [ruleForCommand(c)] : rulesForLine(trimmed(inner), rules);
    });
};

/**
 * The rules "Always allow" would add for a request, so that the same one isn't asked again: short
 * commands as they are, long ones by their first two words (`git commit *`). Empty when no rule
 * worth having would do that.
 */
export const suggestRules = (
  asks: Asks | null,
  rules: ReadonlyArray<PermissionRule> = [],
): ReadonlyArray<string> => {
  if (!asks) return [];
  if (!("command" in asks))
    return [(asks.target ? `${asks.tool} ${asks.target}` : asks.tool).replaceAll("*", "\\*")];
  const wanted = rulesForLine(trimmed(unwrapShell(asks.command)), rules);
  return wanted.includes(null) ? [] : [...new Set(wanted.flatMap((rule) => rule ?? []))];
};
