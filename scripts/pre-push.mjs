// The pre-push hook: only what passed `pnpm run ready` goes out. Git gives a line for each ref.
import fs from "node:fs";

import { isReady } from "./ready.mjs";

const GONE = /^0+$/;
const refs = fs.readFileSync(0, "utf8").split("\n").filter(Boolean);
for (const [localRef, commit] of refs.map((line) => line.split(" "))) {
  if (GONE.test(commit) || isReady(commit)) continue; // deleting a branch, or checked
  console.error(`${localRef} hasn't passed the checks on this machine. Run: pnpm run ready`);
  process.exit(1);
}
