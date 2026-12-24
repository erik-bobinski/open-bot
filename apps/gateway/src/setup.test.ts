import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { nameCommand } from "./setup.ts";

describe("nameCommand", () => {
  let dir = "";
  let bin = "";
  const built = (name: string) => {
    const entry = NodePath.join(dir, name);
    NodeFS.writeFileSync(entry, "#!/usr/bin/env node\n", { mode: 0o755 });
    return entry;
  };
  beforeEach(() => {
    dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-setup-"));
    bin = NodePath.join(dir, "home", ".local", "bin");
  });
  afterEach(() => NodeFS.rmSync(dir, { recursive: true, force: true }));

  it("makes a command that runs the build", () => {
    const entry = built("bin.mjs");
    const link = nameCommand(entry, bin)!;
    expect(link).toBe(NodePath.join(bin, "open-bot-gateway"));
    expect(NodeFS.realpathSync(link)).toBe(NodeFS.realpathSync(entry));
    expect(() => NodeFS.accessSync(link, NodeFS.constants.X_OK)).not.toThrow();
  });

  it("follows a checkout that moved, and leaves anything else with that name alone", () => {
    nameCommand(built("old.mjs"), bin);
    NodeFS.rmSync(NodePath.join(dir, "old.mjs"));
    const entry = built("new.mjs");
    expect(NodeFS.realpathSync(nameCommand(entry, bin)!)).toBe(NodeFS.realpathSync(entry));

    const link = NodePath.join(bin, "open-bot-gateway");
    NodeFS.unlinkSync(link);
    NodeFS.writeFileSync(link, "mine");
    expect(nameCommand(entry, bin)).toBeNull();
    expect(NodeFS.readFileSync(link, "utf8")).toBe("mine");
  });

  it("does nothing when it runs from source", () => {
    expect(nameCommand("/somewhere/src/bin.ts", bin)).toBeNull();
    expect(NodeFS.existsSync(bin)).toBe(false);
  });
});
