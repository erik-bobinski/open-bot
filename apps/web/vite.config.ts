import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { defineConfig } from "vite-plus";

/**
 * Open Bot's version, computed like apps/gateway/src/version.ts: `<major>.<minor>` from the root
 * package.json plus the commit count, and the commit itself. Shown in Settings → About.
 */
const build = (() => {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  let base = "0.0";
  try {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    base = String(pkg.version ?? "0.0.0")
      .split(".")
      .slice(0, 2)
      .join(".");
  } catch {
    // keep the fallback
  }
  try {
    const [commit = "", seconds = "0"] = git("log", "-1", "--format=%h %ct").split(" ");
    return {
      version: `${base}.${git("rev-list", "--count", "HEAD")}`,
      commit,
      committedAt: Number(seconds) * 1000,
    };
  } catch {
    return { version: `${base}.0`, commit: "", committedAt: 0 };
  }
})();

export default defineConfig({
  // The Electron shell loads the build from `openbot://app/` and the gateway serves it at `/`,
  // so every asset URL must be relative.
  base: "./",
  plugins: [react(), tailwindcss()],
  define: {
    __BUILD_VERSION__: JSON.stringify(build.version),
    __BUILD_COMMIT__: JSON.stringify(build.commit),
    __BUILD_COMMITTED_AT__: JSON.stringify(build.committedAt),
  },
  server: { port: 5180, strictPort: true },
  preview: { port: 5180 },
  build: { outDir: "dist", sourcemap: true, chunkSizeWarningLimit: 2000 },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
