import * as NodeDns from "node:dns/promises";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { GatewayConfig } from "./config.ts";
import * as Pairing from "./pairing.ts";

/**
 * `GET /site-icon/:site?token=…`: a website's own icon, for the cards bots show. The gateway fetches
 * and keeps it, so the apps never contact those sites, and a card can name any site without
 * anyone adding a logo first.
 */
const KEEP_MS = 30 * 86_400_000;
/** A site without an icon (or down) is asked again after this long. */
const RETRY_MS = 86_400_000;
const MAX_BYTES = 400_000;
const TYPES: Record<string, string> = {
  "image/png": "png",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** Addresses that aren't the public internet: the gateway mustn't be a way to reach its network. */
const PRIVATE = new NodeNet.BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 127],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  PRIVATE.addSubnet(net, bits, "ipv6");
export const isPublicAddress = (address: string): boolean => {
  const bare = address.replace(/^::ffff:(?=\d+\.)/i, ""); // an IPv4 address in IPv6 clothes
  const family = NodeNet.isIP(bare);
  return family !== 0 && !PRIVATE.check(bare, family === 6 ? "ipv6" : "ipv4");
};

/** A public domain name: letters in the last part (so no IP address), no port, no local names. */
export const isSite = (site: string): boolean =>
  site.length <= 100 &&
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(site) &&
  !/\.(?:local|localhost|internal|lan|home|arpa|ts\.net)$/.test(site);

interface Fetched {
  readonly url: URL;
  readonly type: string;
  readonly bytes: Buffer;
}

/** Follows redirects by hand, so every hop is checked. */
const get = async (start: URL): Promise<Fetched | null> => {
  let url = start;
  for (let hop = 0; hop < 5; hop++) {
    if (url.protocol !== "https:" || url.port || !isSite(url.hostname)) return null;
    const addresses = await NodeDns.lookup(url.hostname, { all: true });
    if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) return null;
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "user-agent": "Mozilla/5.0 (compatible; site-icon)", accept: "*/*" },
      signal: AbortSignal.timeout(6_000),
    });
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) {
      await res.body?.cancel();
      url = new URL(next, url);
      continue;
    }
    if (!res.ok || !res.body) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES * 4) return null;
      chunks.push(chunk);
    }
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    return { url, type, bytes: Buffer.concat(chunks) };
  }
  return null;
};

/** Icon links in a page, the best first: Apple's (180px, made to fill a tile), then the largest. */
export const iconLinks = (html: string, base: URL): URL[] => {
  const found: Array<{ url: URL; rank: number }> = [];
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const attr = (name: string) =>
      new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")
        .exec(tag)
        ?.slice(1)
        .find((v) => v !== undefined) ?? "";
    const rel = attr("rel").toLowerCase();
    if (!/\bicon\b|apple-touch-icon/.test(rel) || !attr("href")) continue;
    const size = Number(/^\d+/.exec(attr("sizes"))?.[0] ?? 0);
    try {
      const url = new URL(attr("href").replaceAll("&amp;", "&"), base);
      if (url.pathname.endsWith(".svg")) continue; // not one of TYPES
      found.push({ url, rank: rel.includes("apple") ? 10_000 + size : size });
    } catch {
      // not a link
    }
  }
  return found.sort((a, b) => b.rank - a.rank).map((f) => f.url);
};

const findIcon = async (site: string): Promise<{ ext: string; bytes: Buffer } | null> => {
  const page = await get(new URL(`https://${site}/`)).catch(() => null);
  const home = page?.url ?? new URL(`https://${site}/`);
  const candidates = [
    ...(page?.type === "text/html" ? iconLinks(page.bytes.toString("utf8"), home).slice(0, 3) : []),
    new URL("/apple-touch-icon.png", home),
    new URL("/favicon.ico", home),
    ...(site.startsWith("www.") ? [] : [new URL(`https://www.${site}/favicon.ico`)]),
  ];
  for (const url of candidates) {
    const icon = await get(url).catch(() => null);
    const ext = icon && TYPES[icon.type];
    if (ext && icon.bytes.length > 60 && icon.bytes.length <= MAX_BYTES)
      return { ext, bytes: icon.bytes };
  }
  return null;
};

/** The kept icon's file, fetching it when it's missing or old. Null: the site has none. */
const iconFile = async (dir: string, site: string): Promise<string | null> => {
  NodeFS.mkdirSync(dir, { recursive: true });
  const kept = NodeFS.readdirSync(dir).find((f) => f.slice(0, f.lastIndexOf(".")) === site);
  if (kept) {
    const file = NodePath.join(dir, kept);
    const age = Date.now() - NodeFS.statSync(file).mtimeMs;
    const none = kept.endsWith(".none");
    if (age < (none ? RETRY_MS : KEEP_MS)) return none ? null : file;
  }
  const icon = await findIcon(site);
  if (!icon && kept && !kept.endsWith(".none")) return NodePath.join(dir, kept); // the old one will do
  if (kept) NodeFS.rmSync(NodePath.join(dir, kept), { force: true });
  const file = NodePath.join(dir, `${site}.${icon?.ext ?? "none"}`);
  NodeFS.writeFileSync(file, icon?.bytes ?? "");
  return icon ? file : null;
};

/** One fetch per site at a time, however many cards ask. */
const asking = new Map<string, Promise<string | null>>();

export const SiteIconRoute = HttpRouter.add(
  "GET",
  "/site-icon/:site",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const pairing = yield* Pairing.Pairing;
    const { dataDir } = yield* GatewayConfig;
    const token = new URL(request.url, "http://gateway.local").searchParams.get("token");
    const answer = (status: number) =>
      HttpServerResponse.empty({ status }).pipe(
        HttpServerResponse.setHeader("access-control-allow-origin", "*"),
      );
    if (!(yield* pairing.isAuthorized(token))) return answer(401);
    const { site = "" } = yield* HttpRouter.params;
    if (!isSite(site)) return answer(404);
    const file = yield* Effect.promise(() => {
      const going =
        asking.get(site) ??
        iconFile(NodePath.join(dataDir, "site-icons"), site)
          .catch(() => null)
          .finally(() => asking.delete(site));
      asking.set(site, going);
      return going;
    });
    if (!file) return answer(404);
    const ext = file.slice(file.lastIndexOf(".") + 1);
    const contentType = Object.keys(TYPES).find((type) => TYPES[type] === ext) ?? "image/png";
    return yield* HttpServerResponse.file(file, { contentType }).pipe(
      Effect.map(
        HttpServerResponse.setHeaders({
          "cache-control": "private, max-age=86400",
          "access-control-allow-origin": "*",
          "x-content-type-options": "nosniff",
        }),
      ),
      Effect.orElseSucceed(() => answer(500)),
    );
  }),
);
