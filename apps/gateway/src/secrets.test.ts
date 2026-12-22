import * as NodeFS from "node:fs";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { maskSecrets, removeSecretFiles, writeSecretFiles } from "./secrets.ts";

const ids: string[] = [];
afterEach(() => {
  for (const id of ids.splice(0)) removeSecretFiles(id);
});

describe("secrets", () => {
  it("writes one private file per value and removes them", () => {
    const id = `test-${Date.now()}`;
    ids.push(id);
    const files = writeSecretFiles(id, { password: "hunter2!", "otp code": "123456" });
    expect(Object.keys(files)).toEqual(["password", "otp code"]);
    expect(NodeFS.readFileSync(files.password!, "utf8")).toBe("hunter2!");
    expect(NodeFS.statSync(files.password!).mode & 0o777).toBe(0o600);
    expect(files["otp code"]).toMatch(/otp_code$/);
    removeSecretFiles(id);
    expect(NodeFS.existsSync(files.password!)).toBe(false);
  });

  it("masks values in printed text, but not very short ones", () => {
    expect(maskSecrets("pw is hunter2! ok", ["hunter2!"])).toBe("pw is •••••• ok");
    expect(maskSecrets("a b c", ["a"])).toBe("a b c");
  });
});
