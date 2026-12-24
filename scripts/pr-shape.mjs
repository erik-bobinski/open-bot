// Whether a pull request can be read by a person in a few minutes. GitHub runs it on every one
// (.github/workflows/pull-request.yml); before opening one:
//
//   node scripts/pr-shape.mjs "<title>" <file with the body>
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const TITLE = /^(fix|feat|perf|refactor|test|docs|ci|chore)(\([a-z, -]+\))?: \S.*$/;
export const MAX_TITLE = 72;
/** Changed lines, without the ones nobody reviews line by line. */
export const MAX_LINES = 500;
const UNCOUNTED =
  /(\.test\.[cm]?[jt]sx?$|^docs\/|\.md$|^pnpm-lock\.yaml$|\/verify\/|\/verify\.mjs$)/;
const ON_SCREEN = /^apps\/(web|mobile|desktop)\/src\/.*\.(tsx|css)$/;

/** The text under a heading, without the template's comments; null when it isn't there. */
export const section = (body, heading) => {
  const parts = body
    .replaceAll("\r", "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/^## +/m);
  const found = parts.find((part) => part.split("\n")[0].trim() === heading);
  return found === undefined ? null : found.split("\n").slice(1).join("\n").trim();
};

/** What's wrong with it, in words for whoever opened it. `files`: [{ name, lines }]. */
export const problems = ({ title, body, files }) => {
  const wrong = [];
  if (!TITLE.test(title))
    wrong.push('Title: "fix(web): what someone will notice", in plain words (fix, feat, docs, …).');
  if (title.length > MAX_TITLE)
    wrong.push(`Title: ${title.length} characters; at most ${MAX_TITLE}.`);
  for (const heading of ["Problem", "Change", "How it was checked"]) {
    const text = section(body, heading);
    if (text === null) wrong.push(`Body: there's no "## ${heading}".`);
    else if (text.length < 20) wrong.push(`Body: "${heading}" says too little.`);
  }
  const checked = section(body, "How it was checked") ?? "";
  if (
    /^[\s\-*]*((and |all |the )*(tests|checks|ci) (pass|passes|passed|are green)[\s,.!;]*)+$/i.test(
      checked,
    )
  )
    wrong.push(
      'Body: "tests pass" isn\'t how it was checked. What did you try, and what did you see?',
    );
  if (
    files.some(({ name }) => ON_SCREEN.test(name)) &&
    !/!\[|<img|\.(png|jpe?g|gif|mp4|mov|webm)\b/i.test(body)
  )
    wrong.push(
      "Body: something on screen changed. Show it, or name the screenshot in the Checks (verify-output) that does.",
    );
  const lines = files.reduce((n, f) => n + (UNCOUNTED.test(f.name) ? 0 : f.lines), 0);
  if (lines > MAX_LINES && (section(body, "Why it's this big") ?? "").length < 20)
    wrong.push(
      `Size: ${lines} changed lines, without tests and docs; at most ${MAX_LINES}. Split it, or add "## Why it's this big".`,
    );
  return wrong;
};

const changed = (base) =>
  execFileSync("git", ["diff", "--numstat", "--no-renames", `${base}...HEAD`], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [added, removed, name] = line.split("\t");
      return { name, lines: (Number(added) || 0) + (Number(removed) || 0) };
    });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [title = process.env.PR_TITLE ?? "", file] = process.argv.slice(2);
  const body = file ? fs.readFileSync(file, "utf8") : (process.env.PR_BODY ?? "");
  const wrong = problems({ title, body, files: changed(process.env.PR_BASE ?? "origin/main") });
  for (const problem of wrong) console.log(`- ${problem}`);
  console.log(wrong.length ? "Easier to review with that fixed." : "Good shape.");
  process.exit(wrong.length ? 1 : 0);
}
