import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { launchCommand } from "../launchApps.ts";
import { writeCompositorFiles, writeHomeFiles } from "./look.ts";

const dirs: string[] = [];
const tmp = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-bot-look-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const d of dirs.splice(0)) NodeFS.rmSync(d, { recursive: true, force: true });
});

const read = (...parts: string[]) => NodeFS.readFileSync(NodePath.join(...parts), "utf8");
const xfconf = (home: string, channel: string) =>
  read(home, ".config/xfce4/xfconf/xfce-perchannel-xml", `${channel}.xml`);

describe("bot desktop look", () => {
  it("sets up a new desktop: wallpaper, dock, app settings", () => {
    const home = tmp();
    writeHomeFiles(home);
    expect(read(home, ".local/share/backgrounds/open-bot.svg")).toContain("<svg");
    expect(xfconf(home, "xfce4-desktop")).toContain(
      NodePath.join(home, ".local/share/backgrounds/open-bot.svg"),
    );
    const panel = xfconf(home, "xfce4-panel");
    expect(panel).toContain('value="applicationsmenu"');
    expect(panel).toContain('value="tasklist"');
    expect(panel).toContain('value="clock"');
    expect(read(home, ".config/gtk-3.0/settings.ini")).toContain(
      "gtk-decoration-layout=icon:minimize,maximize,close",
    );
    expect(JSON.parse(read(home, ".config/chromium/Default/Preferences"))).toEqual({
      browser: { custom_chrome_frame: false },
    });
    expect(NodeFS.existsSync(NodePath.join(home, "Downloads"))).toBe(true);
  });

  it("keeps changes made on the desktop once it's set up", () => {
    const home = tmp();
    writeHomeFiles(home);
    const panelPath = NodePath.join(
      home,
      ".config/xfce4/xfconf/xfce-perchannel-xml/xfce4-panel.xml",
    );
    NodeFS.writeFileSync(panelPath, "<channel name='xfce4-panel'>changed</channel>");
    writeHomeFiles(home);
    expect(read(panelPath)).toContain("changed");
  });

  it("has the browser open maximized, on desktops from before that too", () => {
    const home = tmp();
    writeHomeFiles(home);
    const flags = NodePath.join(home, ".config/chromium-flags.conf");
    expect(read(flags).split("\n")).toContain("--start-maximized");
    NodeFS.writeFileSync(flags, "--no-first-run\n--my-own-flag\n");
    writeHomeFiles(home);
    const lines = read(flags).trim().split("\n");
    expect(lines).toContain("--my-own-flag");
    expect(lines).toContain("--start-maximized");
    expect(new Set(lines).size).toBe(lines.length);
    expect(launchCommand("browser") ?? "").not.toContain("--start-maximized");
  });

  it("points a copied desktop at its own wallpaper", () => {
    const from = tmp();
    writeHomeFiles(from);
    const home = tmp();
    NodeFS.cpSync(from, home, { recursive: true });
    writeHomeFiles(home);
    const desktop = xfconf(home, "xfce4-desktop");
    expect(desktop).toContain(home);
    expect(desktop).not.toContain(from);
  });

  it("keeps a browser profile's other settings", () => {
    const home = tmp();
    const prefs = NodePath.join(home, ".config/chromium/Default/Preferences");
    NodeFS.mkdirSync(NodePath.dirname(prefs), { recursive: true });
    NodeFS.writeFileSync(prefs, JSON.stringify({ browser: { has_seen_welcome_page: true }, x: 1 }));
    writeHomeFiles(home);
    expect(JSON.parse(read(prefs))).toEqual({
      browser: { has_seen_welcome_page: true, custom_chrome_frame: false },
      x: 1,
    });
  });

  it("writes the compositor's config", () => {
    const dir = tmp();
    writeCompositorFiles(dir, { sessionFile: "/tmp/x/session", terminal: "xfce4-terminal" });
    expect(read(dir, "rc.xml")).toContain("<layout>icon:iconify,max,close</layout>");
    expect(read(dir, "rc.xml")).toContain('command="xfce4-terminal"');
    expect(read(dir, "autostart")).toContain("/tmp/x/session");
  });
});
