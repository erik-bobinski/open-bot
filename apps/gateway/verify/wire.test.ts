import * as NodeChild from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

/**
 * Does wire.ts notice what would break an app someone has? Each "older app" here is today's
 * definitions without something, as if the something had just been added to the gateway.
 */
const root = NodePath.resolve(import.meta.dirname, "../../..");
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const olderApp = (file: string, from: string | RegExp, to: string) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-wire-"));
  dirs.push(dir);
  const contracts = NodePath.join(dir, "packages/contracts");
  NodeFS.cpSync(NodePath.join(root, "packages/contracts/src"), NodePath.join(contracts, "src"), {
    recursive: true,
  });
  NodeFS.copyFileSync(
    NodePath.join(root, "packages/contracts/package.json"),
    NodePath.join(contracts, "package.json"),
  );
  NodeFS.symlinkSync(
    NodePath.join(root, "packages/contracts/node_modules"),
    NodePath.join(contracts, "node_modules"),
  );
  const path = NodePath.join(contracts, "src", file);
  const before = NodeFS.readFileSync(path, "utf8");
  const after = before.replace(from, to);
  if (from !== "") expect(after, `nothing to change in ${file}`).not.toBe(before);
  NodeFS.writeFileSync(path, after);
  return new Promise<{ code: number | null; said: string }>((done) => {
    const child = NodeChild.spawn("node", ["apps/gateway/verify/wire.ts", dir], { cwd: root });
    let said = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (part: Buffer) => (said += part.toString()));
    child.once("exit", (code) => done({ code, said }));
  });
};

describe.concurrent("the check of messages between versions", () => {
  it("passes when nothing changed", async () => {
    expect(await olderApp("rpc.ts", "", "")).toMatchObject({ code: 0 });
  }, 60_000);

  it("catches an event older apps can't read", async () => {
    const { code, said } = await olderApp("events.ts", /\n {2}GroupRenamed,/, "");
    expect(code, said).toBe(1);
    expect(said).toContain("an older app gets threads.subscribe");
  }, 60_000);

  it("lets through an event that only goes to apps that know it", async () => {
    const { code, said } = await olderApp(
      "events.ts",
      /\n {2}Reacted,([\s\S]*)LATER_EVENTS: ReadonlyArray<ThreadEvent\["_tag"\]> = \["Reacted"\]/,
      '$1LATER_EVENTS: ReadonlyArray<ThreadEvent["_tag"]> = []',
    );
    // The gateway still sends it to apps that say so, which this one doesn't.
    expect(said).not.toContain("an older app gets threads.subscribe");
    expect(code, said).toBe(0);
  }, 60_000);

  it("catches a new value older apps don't have a name for", async () => {
    const { code, said } = await olderApp("domain.ts", /, "antigravity"(?=\])/, "");
    expect(code, said).toBe(1);
    expect(said).toContain("an older app gets bots.create");
  }, 60_000);

  it("catches asking for more than older apps send", async () => {
    const { code, said } = await olderApp("rpc.ts", "    text: Schema.String,\n", "");
    expect(code, said).toBe(1);
    expect(said).toContain("an older app asks threads.send");
  }, 60_000);

  it("catches a call that's gone", async () => {
    const { code, said } = await olderApp(
      "rpc.ts",
      "export const GatewayRpcs = RpcGroup.make(",
      'export const GatewayRpcs = RpcGroup.make(\n  Rpc.make("threads.rename", { success: Schema.String }),',
    );
    expect(code, said).toBe(1);
    expect(said).toContain("threads.rename");
  }, 60_000);
});
