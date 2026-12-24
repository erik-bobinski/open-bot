import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

/**
 * Open Bot's one version number, shared by the gateway, web app and desktop builds:
 * `<major>.<minor>` from the root package.json (bumped when cutting a release) and the commit
 * count as the patch, so every push to main is a higher version (desktop updates rely on that).
 * apps/web/vite.config.ts and .github/workflows/desktop.yml compute it the same way.
 */
const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const root = NodePath.resolve(here, "../../..");

const git = (...args: string[]) =>
  NodeChildProcess.execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

export const BUILD: { version: string; commit?: string; committedAt?: number } = (() => {
  let base = "0.0";
  let exact = "0.0.0";
  try {
    const pkg = JSON.parse(NodeFS.readFileSync(NodePath.join(root, "package.json"), "utf8"));
    exact = String(pkg.version ?? exact);
    base = exact.split(".").slice(0, 2).join(".");
  } catch {
    // keep the fallback
  }
  try {
    const count = git("rev-list", "--count", "HEAD");
    const [commit, seconds] = git("log", "-1", "--format=%h %ct").split(" ");
    return {
      version: `${base}.${count}`,
      ...(commit ? { commit } : {}),
      committedAt: Number(seconds) * 1000,
    };
  } catch {
    return { version: exact }; // not a git checkout
  }
})();
