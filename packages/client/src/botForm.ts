import type {
  Avatar,
  Bot,
  BotInput,
  ProviderKind,
  ProviderModel,
  ProviderStatus,
  RuntimeMode,
} from "@open-bot/contracts";
import { AVATAR_SHAPES, CREATURES } from "@open-bot/contracts";

import { AVATAR_COLORS } from "./avatar.ts";
import { runtimeModeInfo } from "./labels.ts";
import { pinnedModelLabel, providerUsable, useProviders } from "./state/providers.ts";

/**
 * The bot form's logic, shared by web (CreateBotDialog / BotSettingsView) and mobile
 * (CreateBotScreen / BotDetailsScreen): defaults, validation, and what the fields show.
 */
export const PROVIDERS: ReadonlyArray<ProviderKind> = ["codex", "claude", "antigravity"];
export const MODES: ReadonlyArray<RuntimeMode> = [
  "approval-required",
  "auto-accept-edits",
  "full-access",
];

export const inputFromBot = (bot: Bot): BotInput => ({
  name: bot.name,
  avatar: bot.avatar,
  provider: bot.provider,
  model: bot.model,
  cwd: bot.cwd,
  instructions: bot.instructions,
  runtimeMode: bot.runtimeMode,
  computerUse: bot.computerUse,
  computerDesktop: bot.computerDesktop,
  keepDesktopRunning: bot.keepDesktopRunning,
  reasoningEffort: bot.reasoningEffort ?? null,
});

const pick = <T>(items: ReadonlyArray<T>): T => items[Math.floor(Math.random() * items.length)]!;

/**
 * A new bot gets a creature and a color nobody else is using yet (when possible), so every
 * teammate is recognisable at a glance. Once every creature is taken, the other shapes follow.
 */
export const randomAvatar = (taken: ReadonlyArray<Avatar> = []): Avatar => {
  const free = AVATAR_SHAPES.filter((s) => !taken.some((a) => a.shape === s));
  const creatures = CREATURES.filter((s) => free.includes(s));
  const colors = AVATAR_COLORS.filter((c) => !taken.some((a) => a.color === c));
  return {
    shape: pick(creatures.length ? creatures : free.length ? free : CREATURES),
    color: pick(colors.length ? colors : AVATAR_COLORS),
  };
};

/** Default to an agent that's installed and signed in on the gateway (Codex if unknown). */
export const firstReadyProvider = (
  list: ReadonlyArray<ProviderStatus> = useProviders.getState().list ?? [],
): ProviderKind => list.find((p) => p.installed && p.authenticated !== false)?.kind ?? "codex";

/** A blank Create-bot form: random unused avatar, first ready provider, the gateway's cwd. */
export const newBotInput = (defaultCwd: string, bots: ReadonlyArray<Bot>): BotInput => ({
  name: "",
  avatar: randomAvatar(bots.map((b) => b.avatar)),
  provider: firstReadyProvider(),
  model: null,
  cwd: defaultCwd,
  instructions: "",
  runtimeMode: "full-access",
  computerUse: false,
  computerDesktop: "own",
  keepDesktopRunning: false,
  reasoningEffort: null,
});

/**
 * New bot, once the provider list arrives: the first usable provider when the current pick
 * isn't usable (`null` = keep the current one).
 */
export const usableProviderFallback = (
  providers: ReadonlyArray<ProviderStatus>,
  current: ProviderKind,
): ProviderKind | null => {
  if (providerUsable(providers.find((p) => p.kind === current))) return null;
  return PROVIDERS.find((k) => providerUsable(providers.find((p) => p.kind === k))) ?? null;
};

export const sameInput = (a: BotInput, b: BotInput): boolean =>
  a.name === b.name &&
  a.avatar.shape === b.avatar.shape &&
  a.avatar.color === b.avatar.color &&
  a.provider === b.provider &&
  a.model === b.model &&
  a.cwd === b.cwd &&
  a.instructions === b.instructions &&
  a.runtimeMode === b.runtimeMode &&
  a.computerUse === b.computerUse &&
  (a.computerDesktop ?? "mine") === (b.computerDesktop ?? "mine") &&
  (a.keepDesktopRunning ?? false) === (b.keepDesktopRunning ?? false) &&
  (a.reasoningEffort ?? null) === (b.reasoningEffort ?? null);

export const cleanInput = (form: BotInput): BotInput => ({
  ...form,
  name: form.name.trim(),
  cwd: form.cwd.trim(),
});

export const inputValid = (form: BotInput): boolean =>
  form.name.trim().length > 0 && form.cwd.trim().length > 0;

export const colorName = (c: string): string => c.charAt(0).toUpperCase() + c.slice(1);

/** The Provider field's hint (may contain `code` spans): readiness, or why it isn't usable. */
export const providerHint = (
  current: ProviderStatus | undefined,
  providers: ReadonlyArray<ProviderStatus> | null,
  error: string | null,
): string | undefined =>
  error
    ? error
    : current
      ? !current.installed
        ? "Not installed on the gateway host"
        : current.authenticated === false
          ? current.detail || "Not signed in on the gateway host"
          : current.detail
      : providers === null
        ? "Checking the gateway…"
        : undefined;

/**
 * A provider's detail for a row that already shows its status: a "Not signed in — …" lead
 * would repeat the status badge beside it, so it's dropped there (the picker keeps it).
 */
export const detailBesideStatus = (p: ProviderStatus): string => {
  if (p.authenticated !== false || !p.installed) return p.detail;
  const rest = p.detail.replace(/^not (?:signed|logged) in\s*[—–:.-]?\s*/i, "");
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : p.detail;
};

/** Splits a provider detail on backticks: odd pieces are code. */
export const detailPieces = (detail: string): ReadonlyArray<{ text: string; code: boolean }> =>
  detail.split("`").map((text, i) => ({ text, code: i % 2 === 1 }));

/** The Model field: "Default (…)" plus the provider's models, and an unknown pinned id kept. */
export const modelChoices = (
  models: ReadonlyArray<ProviderModel>,
  model: string | null,
): { defaultLabel: string; models: ReadonlyArray<{ id: string; label: string }> } => {
  const defaultModel = models.find((m) => m.isDefault);
  const known = model === null || models.some((m) => m.id === model);
  return {
    defaultLabel: defaultModel ? `Default (${defaultModel.label})` : "Default",
    models: [
      ...models.map((m) => ({ id: m.id, label: m.label })),
      ...(!known && model ? [{ id: model, label: pinnedModelLabel(model) }] : []),
    ],
  };
};

/** Under Permissions: full access spells out what the bot may do without asking. */
export const permissionsHint = (
  form: Pick<BotInput, "runtimeMode" | "computerUse">,
  hostname: string,
): { text: string; warn: boolean } =>
  form.runtimeMode === "full-access"
    ? {
        text: `This bot can run commands${form.computerUse ? ` and click on ${hostname}` : ""} without asking.`,
        warn: true,
      }
    : { text: runtimeModeInfo[form.runtimeMode].detail, warn: false };

/** Body of the "Enable full access?" / "Enable computer access?" confirmation. */
export const fullAccessWarning = (
  confirm: "full-access" | "computer",
  computerUse: boolean,
  hostname: string,
): string =>
  `This bot can run commands${computerUse || confirm === "computer" ? ` and click on ${hostname}` : ""} without asking.`;

export const COMPUTER_USE_DETAIL =
  "See the screen and click, type and open apps on the gateway host. Looking is free; every other action follows Permissions.";
