import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  GatewayError,
  NotFoundError,
  type VaultItem,
  type VaultItemInput,
  type VaultKind,
  type VaultSecret,
} from "@open-bot/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { GatewayConfig } from "./config.ts";

/**
 * Vault: logins and secrets the user saves once so their bots can use them without
 * asking every time, and without the values ever reaching a model or a chat.
 *
 * Kept in `<dataDir>/vault.json` (mode 0600), apart from the SQLite file: the bots' memory server
 * opens that one, never this. Only the gateway reads it. Bots get an item through `vault_use`,
 * which writes the value to a private file (see secrets.ts) and hands back just the path.
 */
export const VAULT_FILE = "vault.json";
export const MAX_ITEMS = 500;
const MAX_NAME = 80;
const MAX_SECRET = 16_384;
const MAX_NOTES = 4_000;
/** Vault values this long or longer are masked in every chat, not just the turn that used them. */
export const MASK_MIN = 8;

/** One saved item, values included. Only this module and the vault_use path see this shape. */
export interface StoredItem {
  readonly id: string;
  readonly kind: VaultKind;
  readonly name: string;
  readonly url: string;
  readonly username: string;
  readonly secret: string;
  readonly notes: string;
  readonly autoUse: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastUsedAt: number | null;
}

interface VaultFileShape {
  readonly version: 1;
  readonly items: ReadonlyArray<StoredItem>;
}

/** The item as clients and bots may see it: no values. */
export const publicItem = (item: StoredItem): VaultItem => ({
  id: item.id,
  kind: item.kind,
  name: item.name,
  url: item.url,
  username: item.username,
  hasSecret: item.secret.length > 0,
  hasNotes: item.notes.length > 0,
  autoUse: item.autoUse,
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
  lastUsedAt: item.lastUsedAt,
});

/** A secret's name works as an env var: letters, digits and underscores, not starting with a digit. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const hostOf = (url: string) => {
  try {
    return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(
      /^www\./,
      "",
    );
  } catch {
    return "";
  }
};

/** Reads and writes the vault file. Synchronous: it's small, and writes are atomic renames. */
export class VaultFile {
  readonly path: string;
  constructor(path: string) {
    this.path = path;
  }

  private read(): StoredItem[] {
    let raw: string;
    try {
      raw = NodeFS.readFileSync(this.path, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    // Whatever made it readable to others, it isn't any more.
    if ((NodeFS.statSync(this.path).mode & 0o077) !== 0) NodeFS.chmodSync(this.path, 0o600);
    const parsed = JSON.parse(raw) as Partial<VaultFileShape>;
    return Array.isArray(parsed.items) ? [...parsed.items] : [];
  }

  private write(items: ReadonlyArray<StoredItem>) {
    const body: VaultFileShape = { version: 1, items };
    const tmp = `${this.path}.${process.pid}.${NodeCrypto.randomBytes(4).toString("hex")}.tmp`;
    NodeFS.mkdirSync(NodePath.dirname(this.path), { recursive: true, mode: 0o700 });
    try {
      NodeFS.writeFileSync(tmp, JSON.stringify(body), { mode: 0o600, flag: "wx" });
      NodeFS.renameSync(tmp, this.path);
    } finally {
      NodeFS.rmSync(tmp, { force: true });
    }
  }

  /** Every item without values, logins then secrets, each by name. */
  list(): VaultItem[] {
    return this.read()
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
      .map(publicItem);
  }

  /** Create (`id` null) or edit an item. Throws a message fit to show the user. */
  save(id: string | null, input: VaultItemInput, now = Date.now()): VaultItem {
    const items = this.read();
    const existing = id === null ? undefined : items.find((i) => i.id === id);
    if (id !== null && !existing) throw new NotFoundError({ entity: "vault item", id });
    if (existing && existing.kind !== input.kind)
      throw new GatewayError({ message: "An item can't change between login and secret." });
    const name = input.name.trim();
    if (!name)
      throw new GatewayError({
        message: input.kind === "login" ? "Give the login a name." : "Give the secret a name.",
      });
    if (name.length > MAX_NAME)
      throw new GatewayError({ message: `Keep the name under ${MAX_NAME} characters.` });
    if (input.kind === "secret" && !ENV_NAME.test(name))
      throw new GatewayError({
        message:
          "Name a secret like an environment variable: letters, digits and _ (e.g. GITHUB_TOKEN).",
      });
    if (items.some((i) => i.id !== id && sameName(i.name, name)))
      throw new GatewayError({ message: `There's already an item called ${name}.` });
    // An empty value on an edit keeps the saved one; a new item needs one.
    const secret = input.secret || existing?.secret || "";
    if (!secret)
      throw new GatewayError({
        message: input.kind === "login" ? "Enter the password." : "Enter the secret's value.",
      });
    if (secret.length > MAX_SECRET)
      throw new GatewayError({ message: "That value is too long for the vault." });
    const notes = (input.notes ?? existing?.notes ?? "").trim();
    if (notes.length > MAX_NOTES)
      throw new GatewayError({ message: `Keep notes under ${MAX_NOTES} characters.` });
    if (!existing && items.length >= MAX_ITEMS)
      throw new GatewayError({ message: `The vault holds at most ${MAX_ITEMS} items.` });
    const item: StoredItem = {
      id: existing?.id ?? NodeCrypto.randomUUID(),
      kind: input.kind,
      name,
      url: input.kind === "login" ? input.url.trim() : "",
      username: input.kind === "login" ? input.username.trim() : "",
      secret,
      notes,
      autoUse: input.autoUse,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastUsedAt: existing?.lastUsedAt ?? null,
    };
    this.write(existing ? items.map((i) => (i.id === item.id ? item : i)) : [...items, item]);
    return publicItem(item);
  }

  delete(id: string): void {
    const items = this.read();
    if (!items.some((i) => i.id === id)) throw new NotFoundError({ entity: "vault item", id });
    this.write(items.filter((i) => i.id !== id));
  }

  reveal(id: string): VaultSecret {
    const item = this.read().find((i) => i.id === id);
    if (!item) throw new NotFoundError({ entity: "vault item", id });
    return { secret: item.secret, notes: item.notes };
  }

  /**
   * What a bot means by `name`: an item's name (ignoring case), its id, or a login's site. Null
   * when nothing (or more than one site) matches.
   */
  find(query: string): StoredItem | null {
    const q = query.trim();
    if (!q) return null;
    const items = this.read();
    const exact = items.find((i) => sameName(i.name, q) || i.id === q);
    if (exact) return exact;
    const host = hostOf(q);
    const bySite = host ? items.filter((i) => i.kind === "login" && hostOf(i.url) === host) : [];
    return bySite.length === 1 ? bySite[0]! : null;
  }

  markUsed(id: string, now = Date.now()): void {
    const items = this.read();
    if (!items.some((i) => i.id === id)) return;
    this.write(items.map((i) => (i.id === id ? { ...i, lastUsedAt: now } : i)));
  }

  /** Long values to mask wherever they might show up in a chat. */
  maskValues(): string[] {
    return this.read()
      .map((i) => i.secret)
      .filter((v) => v.length >= MASK_MIN);
  }
}

export interface VaultShape {
  readonly list: Effect.Effect<ReadonlyArray<VaultItem>, GatewayError>;
  readonly save: (
    id: string | null,
    input: VaultItemInput,
  ) => Effect.Effect<VaultItem, GatewayError | NotFoundError>;
  readonly delete: (id: string) => Effect.Effect<void, GatewayError | NotFoundError>;
  readonly reveal: (id: string) => Effect.Effect<VaultSecret, GatewayError | NotFoundError>;
  /** For vault_use only: the item with its values. */
  readonly find: (query: string) => Effect.Effect<StoredItem | null, GatewayError>;
  readonly markUsed: (id: string) => Effect.Effect<void>;
  /** Saved values to mask in chats (cached; refreshed on every change). */
  readonly maskValues: () => ReadonlyArray<string>;
}

export class Vault extends Context.Service<Vault, VaultShape>()("open-bot/Vault") {}

/** Never put a value in the error: only that something went wrong with the file. */
const fileError = (e: unknown) =>
  e instanceof GatewayError || e instanceof NotFoundError
    ? e
    : new GatewayError({
        message: `Couldn't use the vault file: ${(e as NodeJS.ErrnoException)?.code ?? "unreadable"}`,
      });

export const make = (path: string): VaultShape => {
  const file = new VaultFile(path);
  let mask: string[] | null = null;
  const values = () => {
    if (mask === null) {
      try {
        mask = file.maskValues();
      } catch {
        mask = [];
      }
    }
    return mask;
  };
  const attempt = <A>(f: () => A) =>
    Effect.try({ try: f, catch: fileError }) as Effect.Effect<A, GatewayError | NotFoundError>;
  const changing = <A>(f: () => A) =>
    attempt(() => {
      try {
        return f();
      } finally {
        mask = null;
      }
    });
  return {
    list: attempt(() => file.list()) as Effect.Effect<ReadonlyArray<VaultItem>, GatewayError>,
    save: (id, input) => changing(() => file.save(id, input)),
    delete: (id) => changing(() => file.delete(id)),
    reveal: (id) => attempt(() => file.reveal(id)),
    find: (query) =>
      attempt(() => file.find(query)) as Effect.Effect<StoredItem | null, GatewayError>,
    markUsed: (id) => Effect.ignore(attempt(() => file.markUsed(id))),
    maskValues: values,
  };
};

export const layer = Layer.effect(
  Vault,
  Effect.gen(function* () {
    const config = yield* GatewayConfig;
    return Vault.of(make(NodePath.join(config.dataDir, VAULT_FILE)));
  }),
);
