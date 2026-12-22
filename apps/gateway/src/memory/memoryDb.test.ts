import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vite-plus/test";

import {
  deleteBotMemories,
  forgetMemory,
  listMemories,
  MAX_PER_BOT,
  MemoryError,
  memoryPreamble,
  migrate,
  saveMemory,
  searchMemories,
  secretReason,
  updateMemory,
} from "./memoryDb.ts";

const db = () => {
  const d = new DatabaseSync(":memory:");
  migrate(d);
  return d;
};

describe("bot memory", () => {
  it("saves, de-duplicates, and keeps bots' notes apart while sharing user facts", () => {
    const d = db();
    saveMemory(d, "cody", "Prefers pnpm over npm", false);
    expect(saveMemory(d, "cody", "  Prefers   pnpm over npm ", false).duplicate).toBe(true);
    saveMemory(d, "cody", "User's name is Alex", true);
    saveMemory(d, "clyde", "Works on the website repo", false);
    expect(listMemories(d, "cody").map((e) => e.body)).toEqual([
      "User's name is Alex",
      "Prefers pnpm over npm",
    ]);
    expect(
      listMemories(d, "clyde")
        .map((e) => e.body)
        .sort(),
    ).toEqual(["User's name is Alex", "Works on the website repo"]);
  });

  it("refuses secrets", () => {
    const d = db();
    for (const s of [
      "github token ghp_abcdefghijklmnopqrstuvwx",
      "key sk-proj-ABCDEFGHIJKLMNOPQRSTU",
      "card 4242 4242 4242 4242",
      "password: hunter2hunter",
    ]) {
      expect(secretReason(s)).not.toBeNull();
      expect(() => saveMemory(d, "b", s, false)).toThrow(MemoryError);
    }
    expect(secretReason("Deploys go out on Fridays at 4pm")).toBeNull();
  });

  it("caps each bot, dropping the least recently touched notes", () => {
    const d = db();
    for (let i = 0; i < MAX_PER_BOT + 5; i++) saveMemory(d, "b", `note ${i}`, false);
    const all = listMemories(d, "b");
    expect(all.length).toBe(MAX_PER_BOT);
    expect(all.some((e) => e.body === "note 0")).toBe(false);
  });

  it("searches, updates and forgets only what the bot can see", () => {
    const d = db();
    const a = saveMemory(d, "a", "Production database is Postgres 17", false).entry;
    saveMemory(d, "b", "Production database is SQLite", false);
    expect(searchMemories(d, "a", "production database").map((e) => e.body)).toEqual([
      "Production database is Postgres 17",
    ]);
    expect(updateMemory(d, "a", a.id, "Production database is Postgres 18").body).toContain("18");
    expect(() => forgetMemory(d, "b", a.id)).toThrow(MemoryError);
    forgetMemory(d, "a", a.id);
    expect(listMemories(d, "a")).toEqual([]);
  });

  it("removes a deleted bot's notes but keeps shared facts", () => {
    const d = db();
    saveMemory(d, "a", "private note", false);
    saveMemory(d, "a", "User is in Lisbon", true);
    deleteBotMemories(d, "a");
    expect(listMemories(d, "x").map((e) => e.body)).toEqual(["User is in Lisbon"]);
  });

  it("builds a preamble with instructions and the digest", () => {
    const d = db();
    expect(memoryPreamble(d, "a")).toContain("You don't remember anything yet.");
    saveMemory(d, "a", "Likes terse answers", false);
    const p = memoryPreamble(d, "a");
    expect(p).toContain("memory_save");
    expect(p).toContain("Likes terse answers");
  });
});
