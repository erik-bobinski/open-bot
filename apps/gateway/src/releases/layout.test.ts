import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  desktopFeed,
  keepFor,
  newestFor,
  nightlyDue,
  phoneUpdateFor,
  phoneUpdates,
  point,
  prunePhone,
  readState,
  readTrack,
  versionAt,
  writeState,
  writeTrack,
} from "./layout.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});
const tempDataDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-releases-"));
  dirs.push(dir);
  NodeFS.mkdirSync(NodePath.join(dir, "releases"));
  return dir;
};
const write = (file: string, text = "") => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, text);
};
const phone = (dataDir: string, name: string, version?: string) => {
  const dir = NodePath.join(dataDir, "app-updates/0.2.0", name);
  write(NodePath.join(dir, "metadata.json"), "{}");
  if (version) write(NodePath.join(dir, "version"), `${version}\n`);
};

describe("what a gateway offers its apps", () => {
  it("is never newer than itself", () => {
    expect(newestFor(["0.3.9", "0.3.10", "0.3.85"], "0.3.84")).toBe("0.3.10");
    expect(newestFor(["0.3.85", "0.4.1"], "0.3.90")).toBe("0.3.85");
    expect(newestFor(["0.3.85"], "0.3.85")).toBe("0.3.85");
    expect(newestFor(["0.3.85"], "0.3.84")).toBeUndefined();
  });

  it("is the desktop build that goes with it, on every track", () => {
    const dataDir = tempDataDir();
    for (const v of ["0.3.85", "0.3.90"])
      write(NodePath.join(dataDir, `downloads/desktop/win/Open-Bot-Setup-${v}.yml`));
    write(NodePath.join(dataDir, "downloads/desktop/win/latest.yml")); // from before
    const feed = (running: string) => {
      const file = desktopFeed(dataDir, "win", running);
      return file && NodePath.basename(file);
    };
    expect(feed("0.3.85")).toBe("Open-Bot-Setup-0.3.85.yml");
    expect(feed("0.3.88")).toBe("Open-Bot-Setup-0.3.85.yml");
    expect(feed("0.3.91")).toBe("Open-Bot-Setup-0.3.90.yml");
    expect(feed("0.3.1")).toBeNull();
    expect(desktopFeed(dataDir, "mac", "0.3.91")).toBeNull();
  });

  it("is the phone update that goes with it; one without a version counts as old", () => {
    const dataDir = tempDataDir();
    phone(dataDir, "1000");
    phone(dataDir, "2000", "0.3.85");
    phone(dataDir, "3000", "0.3.90");
    expect(phoneUpdateFor(dataDir, "0.2.0", "0.3.10")).toBe("1000");
    expect(phoneUpdateFor(dataDir, "0.2.0", "0.3.89")).toBe("2000");
    expect(phoneUpdateFor(dataDir, "0.2.0", "0.3.90")).toBe("3000");
    expect(phoneUpdateFor(dataDir, "0.1.0", "0.3.90")).toBeNull();
  });
});

it("makes one nightly a day, at night, and catches up on one it slept through", () => {
  const at = (day: number, hour: number, minute = 0) =>
    new Date(2026, 11, day, hour, minute).getTime();
  const made = at(23, 20, 52);
  expect(nightlyDue(made, at(23, 23, 59))).toBe(false);
  expect(nightlyDue(made, at(24, 3, 59))).toBe(false);
  expect(nightlyDue(made, at(24, 4, 0))).toBe(true);
  expect(nightlyDue(at(24, 4, 1), at(24, 23, 0))).toBe(false);
  expect(nightlyDue(at(24, 4, 1), at(25, 3, 0))).toBe(false);
  expect(nightlyDue(at(24, 4, 1), at(25, 4, 2))).toBe(true);
  expect(nightlyDue(at(24, 4, 1), at(27, 15, 0))).toBe(true); // it was off for days
});

describe("tidying up", () => {
  it("keeps Stable's builds however old they are", () => {
    const all = ["0.3.1", "0.3.2", "0.3.3", "0.3.4", "0.3.5", "0.3.6"];
    expect([...keepFor(all, ["0.3.2", "0.3.6"])].sort()).toEqual([
      "0.3.2",
      "0.3.4",
      "0.3.5",
      "0.3.6",
    ]);
  });

  it("keeps the phone update Stable gives out", () => {
    const dataDir = tempDataDir();
    for (let i = 1; i <= 6; i++) phone(dataDir, `${i}000`, `0.3.${i}`);
    point(dataDir, "stable", "0.3.2");
    point(dataDir, "nightly", "0.3.6");
    prunePhone(dataDir);
    expect(phoneUpdates(dataDir, "0.2.0").map((u) => u.version)).toEqual([
      "0.3.2",
      "0.3.4",
      "0.3.5",
      "0.3.6",
    ]);
  });
});

it("remembers the pick, the pointers and how the move is going", () => {
  const dataDir = tempDataDir();
  expect(readTrack(dataDir)).toBe("stable");
  writeTrack(dataDir, "nightly");
  expect(readTrack(dataDir)).toBe("nightly");
  expect(versionAt(dataDir, "current")).toBeNull();
  point(dataDir, "current", "0.3.85");
  point(dataDir, "current", "0.3.86");
  expect(versionAt(dataDir, "current")).toBe("0.3.86");
  writeState(dataDir, { moving: { to: "0.3.86", waitingFor: ["Scout"] } });
  writeState(dataDir, { problem: "It broke." });
  expect(readState(dataDir)).toEqual({
    track: null,
    movedAt: 0,
    moving: { to: "0.3.86", waitingFor: ["Scout"] },
    problem: "It broke.",
    failed: null,
    lookedAt: 0,
  });
});
