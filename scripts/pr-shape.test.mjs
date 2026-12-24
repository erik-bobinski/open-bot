import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { problems } from "./pr-shape.mjs";

const good = {
  title: "fix(usage): Claude's limits show in Settings → Usage",
  body: `## Problem
Usage said Claude doesn't report its limits. It does.
## Change
- The gateway asks Claude Code for them.
## How it was checked
Opened Settings → Usage: both bars are there. Without the fix they aren't.`,
  files: [{ name: "apps/gateway/src/providers/claude.ts", lines: 60 }],
};
const wrong = (change) => problems({ ...good, ...change }).join("\n");

test("a clear one passes", () => assert.equal(wrong({}), ""));

test("the title says what someone will notice", () => {
  for (const title of ["Update stuff", "fix: ", "Fix(web): x", "wip"])
    assert.match(wrong({ title }), /Title/);
  assert.match(wrong({ title: `fix(web): ${"long ".repeat(20)}` }), /at most 72/);
});

test("the body has its three parts, filled in", () => {
  const template = fs.readFileSync(
    path.join(import.meta.dirname, "../.github/pull_request_template.md"),
    "utf8",
  );
  assert.equal(problems({ ...good, body: template }).length, 3, "the template as it is");
  assert.match(wrong({ body: "It works now." }), /no "## Problem"/);
  assert.equal(wrong({ body: good.body.replaceAll("\n", "\r\n") }), "", "as GitHub sends it");
});

test('"tests pass" isn\'t how it was checked', () => {
  for (const said of ["All tests pass.", "- the checks are green", "CI passes, tests pass"]) {
    const body = good.body.replace(
      /## How it was checked[\s\S]*/,
      `## How it was checked\n${said}`,
    );
    assert.notEqual(wrong({ body }), "", said);
  }
});

test("a change on screen is shown", () => {
  const files = [{ name: "apps/mobile/src/App.tsx", lines: 5 }];
  assert.match(wrong({ files }), /on screen/);
  assert.equal(wrong({ files, body: `${good.body}\n![after](https://example.com/a)` }), "");
  assert.equal(wrong({ files, body: `${good.body}\nScreenshot: \`usage.png\`` }), "");
});

test("a big one says why; tests and docs don't count", () => {
  const files = [{ name: "apps/web/src/lib/a.ts", lines: 501 }];
  assert.match(wrong({ files }), /501 changed lines/);
  const why = `${good.body}\n## Why it's this big\nThe new names have to change everywhere at once.`;
  assert.equal(wrong({ files, body: why }), "");
  const uncounted = ["a.test.ts", "docs/a.md", "pnpm-lock.yaml", "apps/gateway/verify/verify.mjs"];
  assert.equal(wrong({ files: uncounted.map((name) => ({ name, lines: 900 })) }), "");
});
