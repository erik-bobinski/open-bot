import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/**
 * Secrets the user hands a bot through a request_secret card (T3 Code-style). Each value goes to
 * its own file in the user's runtime dir (tmpfs on Linux, so never written to disk), readable only
 * by this user; the bot gets the path and reads it inside the command that needs it, so the value
 * never reaches the model or the chat. Files go when the turn ends, or after FILE_TTL_MS.
 */
export const FILE_TTL_MS = 10 * 60_000;
/** How long a card waits for an answer. */
export const WAIT_MS = 10 * 60_000;
export const MASK = "••••••";

export const secretsRoot = () =>
  NodePath.join(
    process.env.XDG_RUNTIME_DIR || NodeOS.tmpdir(),
    `open-bot-secrets-${process.getuid?.() ?? "user"}`,
  );

/** Field names become file names: keep them boring. */
export const safeFieldName = (name: string) =>
  name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64) || "value";

/** Writes one file per value (mode 0600 in 0700 dirs) and returns name → path. */
export function writeSecretFiles(
  requestId: string,
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  const root = secretsRoot();
  NodeFS.mkdirSync(root, { recursive: true, mode: 0o700 });
  NodeFS.chmodSync(root, 0o700);
  const dir = NodePath.join(root, requestId.replace(/[^A-Za-z0-9-]/g, ""));
  NodeFS.mkdirSync(dir, { mode: 0o700 });
  const files: Record<string, string> = {};
  for (const [name, value] of Object.entries(values)) {
    const file = NodePath.join(dir, safeFieldName(name));
    NodeFS.writeFileSync(file, value, { mode: 0o600, flag: "wx" });
    files[name] = file;
  }
  return files;
}

export function removeSecretFiles(requestId: string) {
  NodeFS.rmSync(NodePath.join(secretsRoot(), requestId.replace(/[^A-Za-z0-9-]/g, "")), {
    recursive: true,
    force: true,
  });
}

/** Replaces any of `values` (4+ characters, so masking stays meaningful) in `text`. */
export function maskSecrets(text: string, values: ReadonlyArray<string>): string {
  let out = text;
  for (const v of values) if (v.length >= 4) out = out.split(v).join(MASK);
  return out;
}
