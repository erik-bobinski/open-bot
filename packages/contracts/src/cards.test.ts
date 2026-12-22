import { describe, expect, it } from "vite-plus/test";

import { cardReply, parseCard, shownCard } from "./cards.ts";

const delivery = {
  source: { name: "Example Shop", site: "https://www.shop.example.com/orders" },
  title: "Out for delivery",
  status: { text: "Today", tone: "good" },
  progress: { steps: ["Ordered", "Shipped", "Out for delivery", "Delivered"], current: 2 },
  links: [{ label: "Track", url: "https://example.com/track?id=1" }],
};

describe("cards", () => {
  it("come back from the tool's reply as they were shown", () => {
    const card = parseCard(delivery);
    expect(card.source.site).toBe("shop.example.com");
    expect(card.progress?.current).toBe(2);
    expect(shownCard(cardReply(card))).toEqual(card);
  });
  it("take a step by name", () => {
    const at = (current: unknown) =>
      parseCard({ ...delivery, progress: { ...delivery.progress, current } }).progress?.current;
    expect(at("Shipped")).toBe(1);
    expect(at(99)).toBe(3);
    expect(() => at("Lost")).toThrow(/progress.current/);
  });
  it("say what's missing", () => {
    expect(() => parseCard({ title: "x" })).toThrow(/source.name/);
    expect(() => parseCard({ source: { name: "x" } })).toThrow(/title/);
    expect(() => parseCard(null)).toThrow();
  });
  it("only link to web pages", () => {
    const { links, items } = parseCard({
      ...delivery,
      links: [
        { label: "Bad", url: "javascript:alert(1)" },
        { label: "Also bad", url: "file:///etc/passwd" },
        { label: "Good", url: "https://example.com" },
      ],
      items: [{ title: "One", url: "data:text/html,x" }],
    });
    expect(links.map((l) => l.label)).toEqual(["Good"]);
    expect(items[0]?.url).toBe("");
  });
  it("shorten long text, and refuse more than a reply can carry", () => {
    expect(parseCard({ ...delivery, title: "x".repeat(500) }).title).toHaveLength(120);
    const url = `https://example.com/${"x".repeat(450)}`;
    const items = Array.from({ length: 8 }, () => ({ title: "Item", url }));
    expect(() => parseCard({ ...delivery, items })).toThrow(/too much/);
  });
  it("aren't read out of anything else", () => {
    expect(shownCard("A card needs a title")).toBeNull();
    expect(shownCard(cardReply(parseCard(delivery)).slice(0, 80))).toBeNull();
    expect(shownCard(null)).toBeNull();
  });
});
