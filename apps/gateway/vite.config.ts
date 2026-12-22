import { defineConfig } from "vite-plus";

// `vp pack` → dist/bin.mjs. npm dependencies (node-pty's native addon, the Claude SDK, effect)
// stay external; the workspace contracts package is bundled in.
export default defineConfig({
  pack: {
    entry: { bin: "src/bin.ts" },
    format: "esm",
    platform: "node",
    outDir: "dist",
    dts: false,
    sourcemap: true,
    clean: true,
    banner: { js: "#!/usr/bin/env node" },
    deps: { alwaysBundle: (id: string) => id.startsWith("@open-bot/") },
  },
});
