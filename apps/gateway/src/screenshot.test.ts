import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "vite-plus/test";

import { screenshot } from "./screenshot.ts";

it.skipIf(process.platform === "win32")(
  "takes PNGs with a grim that can't write JPEG",
  async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-grim-"));
    const grim = NodePath.join(dir, "grim");
    // What Ubuntu's says.
    NodeFS.writeFileSync(
      grim,
      '#!/bin/sh\n[ "$2" = jpeg ] && { echo "jpeg support disabled" >&2; exit 1; }\nprintf "%s" "$*"\n',
      { mode: 0o755 },
    );
    try {
      const shot = { output: "HEADLESS-1", scale: 0.5, quality: 70 };
      const take = () => screenshot(grim, shot, { PATH: process.env.PATH ?? "" });
      // Two at once, before either knows, and one after.
      for (const taken of [...(await Promise.all([take(), take()])), await take()]) {
        expect(taken.mime).toBe("image/png");
        expect(taken.stdout.toString()).toBe("-t png -l 1 -s 0.5 -o HEADLESS-1 -");
      }
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  },
);
