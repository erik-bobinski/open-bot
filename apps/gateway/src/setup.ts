import * as NodeChild from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline/promises";

import { antigravityAdapter } from "./providers/antigravity.ts";
import { claudeAdapter } from "./providers/claude.ts";
import { codexAdapter } from "./providers/codex.ts";
import { run, which } from "./providers/process.ts";

/**
 * First-run experience on the machine that will host the bots:
 *   open-bot-gateway doctor   — what works, what's missing, and the exact fix for each
 *   open-bot-gateway setup    — doctor + background service + remote access + pair a device
 *   open-bot-gateway pair     — wait for "Request access" from an app and approve it
 * Plain Node (not Effect) on purpose: it's an interactive terminal script.
 */
const tty = process.stdout.isTTY;
const c = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = c("1");
const dim = c("2");
const green = c("32");
const yellow = c("33");
const red = c("31");
const OK = green("✓");
const WARN = yellow("!");
const BAD = red("✗");

const line = (mark: string, title: string, detail = "", fix = "") => {
  console.log(`  ${mark} ${title}${detail ? dim(` — ${detail}`) : ""}`);
  if (fix) console.log(`      ${dim("→")} ${fix}`);
};

export interface DoctorResult {
  readonly agentsReady: number;
  readonly tailscaleHost: string | null;
}

const nodeMajor = () => Number(process.versions.node.split(".")[0]);

export async function doctor(): Promise<DoctorResult> {
  console.log(
    `\n${bold("Open Bot gateway check")} ${dim(`on ${NodeOS.hostname()} (${NodeOS.platform()} ${NodeOS.arch()})`)}\n`,
  );

  console.log(bold("Runtime"));
  const major = nodeMajor();
  if (major >= 24) line(OK, `Node ${process.versions.node}`);
  else
    line(
      BAD,
      `Node ${process.versions.node}`,
      "Open Bot needs Node 24 or newer",
      "Install a current Node (e.g. with mise, fnm or nvm)",
    );

  console.log(
    `\n${bold("Agents")} ${dim("(each bot runs one of these with your own subscription)")}`,
  );
  const hints: Record<string, { install: string; login: string }> = {
    codex: { install: "npm install -g @openai/codex", login: "codex login" },
    claude: { install: "npm install -g @anthropic-ai/claude-code", login: "claude auth login" },
    antigravity: {
      install: "Install the Antigravity CLI (agy) from antigravity.google",
      login: "run `agy` once and sign in",
    },
  };
  let agentsReady = 0;
  const statuses = await Promise.all(
    [codexAdapter, claudeAdapter, antigravityAdapter].map((a) =>
      a.probe().catch(() => ({
        kind: a.kind,
        label: a.label,
        installed: false,
        authenticated: false,
        version: null,
        detail: "check failed",
        models: [],
      })),
    ),
  );
  for (const s of statuses) {
    const hint = hints[s.kind]!;
    if (!s.installed) line(WARN, s.label, "not installed", hint.install);
    else if (s.authenticated === false)
      line(WARN, `${s.label} ${dim(s.version ?? "")}`, "not signed in", hint.login);
    else {
      agentsReady++;
      line(OK, `${s.label} ${dim(s.version ?? "")}`, s.detail);
    }
  }
  if (agentsReady === 0)
    console.log(
      `      ${red("At least one agent must be installed and signed in for bots to work.")}`,
    );

  console.log(
    `\n${bold("Computer control")} ${dim("(optional: watch and drive this machine's desktop)")}`,
  );
  if (NodeOS.platform() !== "linux") {
    line(WARN, "Desktop control", "currently supported on Linux with Hyprland only");
  } else {
    const rt = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 1000}`;
    const hypr = NodeFS.existsSync(NodePath.join(rt, "hypr"));
    line(
      hypr ? OK : WARN,
      "Hyprland session",
      hypr ? "found" : "not found",
      hypr ? "" : "Desktop control needs a Hyprland session (a headless output works)",
    );
    for (const [tool, why, pkg] of [
      ["grim", "screen capture", "grim"],
      ["ffmpeg", "live video", "ffmpeg"],
      ["ydotool", "mouse & keys", "ydotool (and run ydotoold)"],
    ] as const) {
      const found = which(tool);
      line(found ? OK : WARN, tool, why, found ? "" : `Install ${pkg}`);
    }
    const ydSock = process.env.YDOTOOL_SOCKET ?? NodePath.join(rt, ".ydotool_socket");
    if (which("ydotool"))
      line(
        NodeFS.existsSync(ydSock) ? OK : WARN,
        "ydotoold",
        NodeFS.existsSync(ydSock) ? "running" : "not running",
        NodeFS.existsSync(ydSock) ? "" : "systemctl --user enable --now ydotool",
      );
  }

  console.log(`\n${bold("Remote access")} ${dim("(reach the gateway from your other devices)")}`);
  const tailscaleHost = await tailscaleDnsName();
  if (tailscaleHost) line(OK, "Tailscale", `this machine is ${tailscaleHost}`);
  else if (which("tailscale"))
    line(WARN, "Tailscale", "installed but not connected", "tailscale up");
  else
    line(
      WARN,
      "Tailscale",
      "not installed",
      "Recommended: install Tailscale on this machine and your devices (tailscale.com/download)",
    );
  console.log("");
  return { agentsReady, tailscaleHost };
}

async function tailscaleDnsName(): Promise<string | null> {
  if (!which("tailscale")) return null;
  const r = await run("tailscale", ["status", "--json"], { timeoutMs: 5000 });
  try {
    const self = JSON.parse(r.stdout)?.Self;
    return self?.Online === false ? null : String(self?.DNSName ?? "").replace(/\.$/, "") || null;
  } catch {
    return null;
  }
}

const ask = async (
  rl: NodeReadline.Interface | null,
  question: string,
  yes: boolean,
): Promise<boolean> => {
  if (yes || !rl) return yes;
  const a = (await rl.question(`${question} ${dim("[Y/n]")} `)).trim().toLowerCase();
  return a === "" || a === "y" || a === "yes";
};

const sh = (cmd: string, args: ReadonlyArray<string>) =>
  new Promise<{ code: number | null; out: string }>((resolve) => {
    const p = NodeChild.spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", (e) => resolve({ code: -1, out: String(e) }));
    p.on("close", (code) => resolve({ code, out }));
  });

/** The command systemd should run: this same node + entry (source or built). */
const selfInvocation = (port: number, dataDir: string | undefined) =>
  [
    process.execPath,
    ...process.execArgv.filter((a) => !a.startsWith("--watch")),
    process.argv[1] ?? "",
    "serve",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    ...(dataDir ? ["--data-dir", dataDir] : []),
  ]
    .map((a) => (/\s/.test(a) ? `"${a}"` : a))
    .join(" ");

const COMMAND = "open-bot-gateway";

/**
 * Puts the built gateway in `bin` under the name every hint uses. Returns that path, or null when
 * there's nothing to do: it runs from source, or something that isn't a link has the name.
 */
export function nameCommand(entry: string, bin: string): string | null {
  if (NodePath.extname(entry) !== ".mjs") return null;
  const link = NodePath.join(bin, COMMAND);
  const there = NodeFS.lstatSync(link, { throwIfNoEntry: false });
  if (there && !there.isSymbolicLink()) return null;
  NodeFS.mkdirSync(bin, { recursive: true });
  if (there) NodeFS.unlinkSync(link); // from a checkout that moved, say
  NodeFS.symlinkSync(entry, link);
  return link;
}

export interface SetupOptions {
  readonly port: number;
  readonly dataDir: string | undefined;
  readonly yes: boolean;
  readonly service: boolean;
  readonly tailscale: boolean;
  readonly tailscalePort: number;
  /** Where the owner token lives, for the pairing step. */
  readonly ownerToken: string;
}

export async function setup(o: SetupOptions): Promise<void> {
  const rl = process.stdin.isTTY
    ? NodeReadline.createInterface({ input: process.stdin, output: process.stdout })
    : null;
  try {
    const { tailscaleHost } = await doctor();
    // Already found: someone gave it the name themselves.
    if (!which(COMMAND)) {
      const bin = NodePath.join(NodeOS.homedir(), ".local", "bin");
      const link = nameCommand(NodeFS.realpathSync(process.argv[1] ?? ""), bin);
      if (link && !which(COMMAND))
        line(WARN, `${COMMAND} isn't on your PATH`, "", `Add ${bin} to it, or run ${link}`);
    }

    // ── 1. keep it running ─────────────────────────────────────────────────────
    console.log(bold("1. Keep the gateway running"));
    let running = await gatewayAnswers(o.port);
    if (running) line(OK, `Gateway already running on 127.0.0.1:${o.port}`);
    else if (o.service && NodeOS.platform() === "linux" && which("systemctl")) {
      if (
        await ask(
          rl,
          `  Install it as a background service (systemd user unit) so it starts at login?`,
          o.yes,
        )
      ) {
        const unitDir = NodePath.join(NodeOS.homedir(), ".config", "systemd", "user");
        NodeFS.mkdirSync(unitDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(unitDir, "open-bot-gateway.service"),
          `[Unit]\nDescription=Open Bot gateway\nAfter=graphical-session.target network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\nExecStart=${selfInvocation(o.port, o.dataDir)}\nRestart=on-failure\nRestartSec=3\nSuccessExitStatus=130 143\nUnsetEnvironment=ANTHROPIC_API_KEY ANTHROPIC_BASE_URL ANTHROPIC_AUTH_TOKEN OPENAI_API_KEY CLAUDE_CONFIG_DIR\n\n[Install]\nWantedBy=default.target\n`,
        );
        const r = await sh("systemctl", ["--user", "daemon-reload"]).then(() =>
          sh("systemctl", ["--user", "enable", "--now", "open-bot-gateway"]),
        );
        if (r.code === 0)
          line(OK, "Installed and started", "systemctl --user status open-bot-gateway");
        else line(BAD, "Couldn't start the service", r.out.trim().split("\n").at(-1) ?? "");
        const linger = await run(
          "loginctl",
          ["show-user", NodeOS.userInfo().username, "--property=Linger"],
          { timeoutMs: 4000 },
        );
        if (!/Linger=yes/.test(linger.stdout))
          line(
            WARN,
            "It stops when you log out",
            "",
            `To keep bots running while logged out: sudo loginctl enable-linger ${NodeOS.userInfo().username}`,
          );
        for (let i = 0; i < 20 && !running; i++) {
          await new Promise((r) => setTimeout(r, 500));
          running = await gatewayAnswers(o.port);
        }
      }
    }
    if (!running) {
      line(
        WARN,
        "The gateway isn't running",
        "",
        `Start it with: ${selfInvocation(o.port, o.dataDir)}`,
      );
      console.log(dim("  (setup continues; pairing needs it running)\n"));
    } else console.log("");

    // ── 2. reach it from other devices ─────────────────────────────────────────
    console.log(bold("2. Reach it from your other devices"));
    let url = `http://127.0.0.1:${o.port}`;
    if (tailscaleHost && o.tailscale) {
      const serveUrl = `https://${tailscaleHost}:${o.tailscalePort}`;
      const status = await run("tailscale", ["serve", "status", "--json"], { timeoutMs: 5000 });
      const already =
        status.stdout.includes(`:${o.tailscalePort}"`) &&
        status.stdout.includes(`127.0.0.1:${o.port}`);
      if (already) {
        line(OK, "Tailscale Serve", serveUrl);
        url = serveUrl;
      } else if (
        await ask(
          rl,
          `  Share it privately on your tailnet at ${serveUrl}? (tailscale serve, tailnet-only)`,
          o.yes,
        )
      ) {
        const r = await sh("tailscale", [
          "serve",
          "--bg",
          `--https=${o.tailscalePort}`,
          `http://127.0.0.1:${o.port}`,
        ]);
        if (r.code === 0) {
          line(OK, "Tailscale Serve", serveUrl);
          url = serveUrl;
        } else
          line(
            BAD,
            "tailscale serve failed",
            r.out.trim().split("\n").at(-1) ?? "",
            "You may need: sudo tailscale set --operator=$USER",
          );
      }
    } else if (!tailscaleHost) {
      line(
        WARN,
        "No Tailscale",
        "the gateway only listens on this machine",
        "Install Tailscale here and on your devices, then run setup again",
      );
    } else {
      line(
        WARN,
        "Skipped Tailscale Serve",
        "the gateway only listens on this machine",
        `Share it later: tailscale serve --bg --https=${o.tailscalePort} http://127.0.0.1:${o.port}`,
      );
    }
    console.log(`\n  ${bold("Gateway URL:")} ${url}\n`);

    // ── 3. pair the first device ───────────────────────────────────────────────
    console.log(bold("3. Connect the app"));
    console.log(
      `  Open Open Bot on your computer or phone, enter ${bold(url)} and click ${bold("Request access")}.`,
    );
    if (running && rl) {
      console.log(
        dim(
          "  You'll approve the code it shows right here. (Ctrl+C to skip; run `open-bot-gateway pair` later.)\n",
        ),
      );
      await pairWatch({ port: o.port, ownerToken: o.ownerToken, rl, once: true });
    } else {
      console.log(
        dim(
          "  Then approve the code it shows with `open-bot-gateway pair` (or `pair approve <code>`).",
        ),
      );
    }
    console.log(
      `\n${green("All set.")} ${dim("Re-check anytime with `open-bot-gateway doctor`.")}\n`,
    );
  } finally {
    rl?.close();
  }
}

async function gatewayAnswers(port: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

interface Pending {
  code: string;
  name: string;
  from: string;
  expiresAt: number;
}

const fmtCode = (code: string) =>
  code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code;

/** Waits for pairing requests and asks to approve each (or approves all with `autoApprove`). */
export async function pairWatch(o: {
  port: number;
  ownerToken: string;
  rl?: NodeReadline.Interface | null;
  once?: boolean;
}): Promise<void> {
  const rl =
    o.rl ??
    (process.stdin.isTTY
      ? NodeReadline.createInterface({ input: process.stdin, output: process.stdout })
      : null);
  const own = !o.rl;
  const headers = { authorization: `Bearer ${o.ownerToken}`, "content-type": "text/plain" };
  const seen = new Set<string>();
  if (!(await gatewayAnswers(o.port))) {
    console.log(
      `${BAD} The gateway isn't answering on 127.0.0.1:${o.port}. Start it first (open-bot-gateway serve).`,
    );
    return;
  }
  console.log(dim("Waiting for a device to request access… (Ctrl+C to stop)"));
  try {
    for (;;) {
      let pending: Pending[] = [];
      try {
        const r = await fetch(`http://127.0.0.1:${o.port}/api/pair/pending`, { headers });
        if (r.ok) pending = (await r.json()) as Pending[];
      } catch {
        // gateway restarting; keep waiting
      }
      for (const p of pending) {
        if (seen.has(p.code)) continue;
        seen.add(p.code);
        console.log(`\n  ${bold(fmtCode(p.code))}  ${p.name} ${dim(`(from ${p.from})`)}`);
        const approve = rl
          ? await ask(rl, "  Approve this device? Check the code matches what it shows.", false)
          : false;
        if (!rl) {
          console.log(dim(`  Approve with: open-bot-gateway pair approve ${fmtCode(p.code)}`));
          continue;
        }
        const r = await fetch(
          `http://127.0.0.1:${o.port}/api/pair/${approve ? "approve" : "deny"}`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({ code: p.code }),
          },
        );
        console.log(
          r.ok
            ? `  ${approve ? OK + " Approved" : BAD + " Denied"} ${p.name}`
            : `  ${BAD} ${(await r.text()).slice(0, 120)}`,
        );
        if (approve && o.once) return;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  } finally {
    if (own) rl?.close();
  }
}
