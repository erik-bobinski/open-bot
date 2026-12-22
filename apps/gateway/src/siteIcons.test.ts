import { describe, expect, it } from "vite-plus/test";

import { iconLinks, isPublicAddress, isSite } from "./siteIcons.ts";

describe("site icons", () => {
  it("are only for public websites", () => {
    for (const ok of ["example.com", "www.shop.example.co.uk", "a-b.dev"])
      expect(isSite(ok)).toBe(true);
    for (const no of [
      "localhost",
      "127.0.0.1",
      "nas.local",
      "box.tail1234.ts.net",
      "example.com:8080",
      "../etc",
      "",
    ])
      expect(isSite(no)).toBe(false);
  });
  it("are never fetched from the gateway's own network", () => {
    for (const ok of ["93.184.216.34", "2606:2800:220:1::1"])
      expect(isPublicAddress(ok)).toBe(true);
    for (const no of [
      "10.1.2.3",
      "100.101.102.103",
      "127.0.0.1",
      "169.254.169.254",
      "192.168.1.1",
      "::1",
      "fd7a::1",
      "::ffff:10.0.0.1",
      "nonsense",
    ])
      expect(isPublicAddress(no)).toBe(false);
  });
  it("prefer the one made for a tile", () => {
    const html = `<link rel="icon" href="/16.png" sizes="16x16"><LINK rel='shortcut icon' href=/32.ico sizes=32x32>
      <link href="//cdn.example.com/touch.png?a=1&amp;b=2" rel="apple-touch-icon"><link rel="stylesheet" href="/x.css">
      <link rel="icon" href="/mark.svg">`;
    expect(iconLinks(html, new URL("https://example.com/")).map(String)).toEqual([
      "https://cdn.example.com/touch.png?a=1&b=2",
      "https://example.com/32.ico",
      "https://example.com/16.png",
    ]);
  });
});
