import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { buildManifest, latestUpdate, multipart, signatureHeader } from "./appUpdates.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

/** A minimal `expo export` output, published at `publishedAt`. */
const publish = (dataDir: string, runtimeVersion: string, publishedAt: string) => {
  const dir = NodePath.join(dataDir, "app-updates", runtimeVersion, publishedAt);
  NodeFS.mkdirSync(NodePath.join(dir, "_expo/static/js/ios"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(dir, "assets"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(dir, "_expo/static/js/ios/index.hbc"),
    `bundle ${publishedAt}`,
  );
  NodeFS.writeFileSync(NodePath.join(dir, "assets/abc"), "png bytes");
  NodeFS.writeFileSync(
    NodePath.join(dir, "metadata.json"),
    JSON.stringify({
      version: 0,
      bundler: "metro",
      fileMetadata: {
        ios: {
          bundle: "_expo/static/js/ios/index.hbc",
          assets: [{ path: "assets/abc", ext: "png" }],
        },
      },
    }),
  );
  NodeFS.writeFileSync(NodePath.join(dir, "expoConfig.json"), JSON.stringify({ name: "Open Bot" }));
};

const tempDataDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-updates-"));
  dirs.push(dir);
  return dir;
};

describe("app updates", () => {
  it("serves the newest update for the runtime version, nothing for others", () => {
    const dataDir = tempDataDir();
    publish(dataDir, "0.1.0", "1000");
    publish(dataDir, "0.1.0", "2000");
    publish(dataDir, "0.2.0", "3000");
    expect(latestUpdate(dataDir, "0.1.0")).toBe("2000");
    expect(latestUpdate(dataDir, "0.3.0")).toBeNull();
    expect(latestUpdate(dataDir, "../0.1.0")).toBeNull();
  });

  it("builds a manifest whose hashes match the files, per platform", () => {
    const dataDir = tempDataDir();
    publish(dataDir, "0.1.0", "2000");
    const args = { dataDir, runtimeVersion: "0.1.0", update: "2000", baseUrl: "https://gw" };
    const manifest = buildManifest({ ...args, platform: "ios" });
    expect(manifest).not.toBeNull();
    expect(manifest!.runtimeVersion).toBe("0.1.0");
    expect(manifest!.createdAt).toBe(new Date(2000).toISOString());
    expect(manifest!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(manifest!.launchAsset.hash).toBe(
      NodeCrypto.createHash("sha256").update("bundle 2000").digest("base64url"),
    );
    expect(manifest!.launchAsset.contentType).toBe("application/javascript");
    expect(manifest!.assets).toEqual([
      expect.objectContaining({ contentType: "image/png", fileExtension: ".png" }),
    ]);
    expect(manifest!.launchAsset.url.startsWith("https://gw/api/app-updates/assets?")).toBe(true);
    expect(manifest!.extra).toEqual({ expoClient: { name: "Open Bot" } });
    expect(buildManifest({ ...args, platform: "android" })).toBeNull();
  });

  it("signs so the certificate's public key verifies it, and only that body", () => {
    const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const body = JSON.stringify({ id: "x" });
    const header = signatureHeader(
      body,
      privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    );
    expect(header).toMatch(/^sig="[A-Za-z0-9+/=]+", keyid="main", alg="rsa-v1_5-sha256"$/);
    const sig = Buffer.from(/sig="([^"]+)"/.exec(header)![1]!, "base64");
    expect(NodeCrypto.verify("sha256", Buffer.from(body), publicKey, sig)).toBe(true);
    expect(NodeCrypto.verify("sha256", Buffer.from(`${body} `), publicKey, sig)).toBe(false);
  });

  it("frames parts as multipart/mixed with their headers", () => {
    const { boundary, body } = multipart([
      { name: "manifest", body: "{}", headers: { "expo-signature": 'sig="s"' } },
      { name: "extensions", body: '{"assetRequestHeaders":{}}' },
    ]);
    expect(body.startsWith(`--${boundary}\r\n`)).toBe(true);
    expect(body).toContain('name="manifest"\r\nexpo-signature: sig="s"\r\n\r\n{}\r\n');
    expect(body.endsWith(`\r\n--${boundary}--\r\n`)).toBe(true);
  });
});
