import { defineConfig } from "vite-plus";

// Main + preload are bundled to CJS for Electron; electron itself stays external.
export default defineConfig({
  pack: {
    entry: { main: "src/main.ts", preload: "src/preload.ts" },
    format: "cjs",
    platform: "node",
    outDir: "dist-electron",
    outExtensions: () => ({ js: ".cjs" }),
    dts: false,
    sourcemap: true,
    clean: true,
    define: {
      __OPEN_BOT_DEFAULT_URL__: JSON.stringify(process.env.OPEN_BOT_DEFAULT_URL ?? ""),
    },
    deps: { neverBundle: (id: string) => id === "electron" || id.startsWith("electron/") },
  },
});
