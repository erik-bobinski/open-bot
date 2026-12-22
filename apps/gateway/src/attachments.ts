import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  type AttachmentRef,
  type AttachmentUpload,
  GatewayError,
  type LibraryItem,
} from "@open-bot/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { GatewayConfig } from "./config.ts";

/**
 * Files users attach to messages. Stored on the gateway host — the same machine the agents run
 * on — so every provider can read them by path, and images can also be inlined for vision.
 *   <dataDir>/attachments/<threadId>/<id>-<safe-name>   (+ <id>.json metadata)
 */
export const MAX_BYTES = 25 * 1024 * 1024;
export const MAX_PER_MESSAGE = 10;
/** Image types every provider can look at. */
export const VISION_MIME = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export interface SavedAttachment extends AttachmentRef {
  readonly path: string;
}

export interface AttachmentsShape {
  readonly save: (
    threadId: string,
    uploads: ReadonlyArray<AttachmentUpload>,
  ) => Effect.Effect<ReadonlyArray<SavedAttachment>, GatewayError>;
  readonly find: (threadId: string, id: string) => Effect.Effect<SavedAttachment | undefined>;
  readonly removeThread: (threadId: string) => Effect.Effect<void>;
  /** Everything attached in a chat, newest first (the bot's Library). */
  readonly list: (threadId: string) => Effect.Effect<ReadonlyArray<LibraryItem>>;
}

export class Attachments extends Context.Service<Attachments, AttachmentsShape>()(
  "open-bot/Attachments",
) {}

const safeName = (name: string) =>
  (
    NodePath.basename(name)
      .replace(/[^\w.\- ]+/g, "_")
      .replace(/\s+/g, " ")
      .trim() || "file"
  ).slice(0, 120);
const safeId = (id: string) => /^[a-f0-9-]{36}$/.test(id);

export const make = Effect.gen(function* () {
  const config = yield* GatewayConfig;
  const root = NodePath.join(config.dataDir, "attachments");
  const dirOf = (threadId: string) => NodePath.join(root, threadId.replace(/[^\w-]/g, "_"));

  return Attachments.of({
    save: (threadId, uploads) =>
      Effect.try({
        try: () => {
          if (uploads.length > MAX_PER_MESSAGE)
            throw new Error(`At most ${MAX_PER_MESSAGE} attachments per message.`);
          const dir = dirOf(threadId);
          NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
          return uploads.map((u): SavedAttachment => {
            const bytes = Buffer.from(u.data, "base64");
            if (bytes.length === 0) throw new Error(`"${u.name}" is empty.`);
            if (bytes.length > MAX_BYTES)
              throw new Error(`"${u.name}" is larger than ${MAX_BYTES / 1024 / 1024} MB.`);
            const id = NodeCrypto.randomUUID();
            const name = safeName(u.name);
            const mimeType = u.mimeType || "application/octet-stream";
            const path = NodePath.join(dir, `${id}-${name}`);
            NodeFS.writeFileSync(path, bytes, { mode: 0o600 });
            const ref: AttachmentRef = {
              id,
              name,
              mimeType,
              size: bytes.length,
              kind: mimeType.startsWith("image/") ? "image" : "file",
            };
            NodeFS.writeFileSync(NodePath.join(dir, `${id}.json`), JSON.stringify(ref), {
              mode: 0o600,
            });
            return { ...ref, path };
          });
        },
        catch: (e) => new GatewayError({ message: (e as Error).message }),
      }),

    find: (threadId, id) =>
      Effect.sync(() => {
        if (!safeId(id)) return undefined;
        const dir = dirOf(threadId);
        try {
          const ref = JSON.parse(
            NodeFS.readFileSync(NodePath.join(dir, `${id}.json`), "utf8"),
          ) as AttachmentRef;
          const path = NodePath.join(dir, `${id}-${safeName(ref.name)}`);
          return NodeFS.existsSync(path) ? { ...ref, path } : undefined;
        } catch {
          return undefined;
        }
      }),

    list: (threadId) =>
      Effect.sync(() => {
        const dir = dirOf(threadId);
        let names: string[];
        try {
          names = NodeFS.readdirSync(dir).filter((n) => n.endsWith(".json"));
        } catch {
          return [];
        }
        const items: LibraryItem[] = [];
        for (const name of names) {
          try {
            const path = NodePath.join(dir, name);
            const ref = JSON.parse(NodeFS.readFileSync(path, "utf8")) as AttachmentRef;
            if (!safeId(ref.id)) continue;
            items.push({
              id: ref.id,
              name: ref.name,
              mimeType: ref.mimeType,
              size: ref.size,
              kind: ref.kind,
              threadId,
              addedAt: NodeFS.statSync(path).mtimeMs,
            });
          } catch {
            // a half-written or foreign file: skip it
          }
        }
        return items.sort((a, b) => b.addedAt - a.addedAt);
      }),

    removeThread: (threadId) =>
      Effect.sync(() => NodeFS.rmSync(dirOf(threadId), { recursive: true, force: true })),
  });
});

export const layer = Layer.effect(Attachments, make);

/**
 * Text appended to the prompt so the agent knows what it was given and where the files are
 * (non-image files are only reachable this way; images are also inlined where supported).
 */
export const attachmentNote = (files: ReadonlyArray<SavedAttachment>): string =>
  files.length === 0
    ? ""
    : `\n\n[Attached by the user, saved on this machine:]\n${files
        .map(
          (f) =>
            `- ${f.name} (${f.mimeType}, ${Math.max(1, Math.round(f.size / 1024))} KB): ${f.path}`,
        )
        .join("\n")}`;
