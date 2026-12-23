import type { GatewaySettings } from "@open-bot/contracts";
import { create } from "zustand";

import { newId } from "../newId.ts";
import { call } from "../rpc/gateway.ts";

/** Gateway-wide settings (Settings → Chat), shared by every device. */
export const useGatewaySettings = create<{
  readonly settings: GatewaySettings | null;
  readonly error: string | null;
}>(() => ({ settings: null, error: null }));

export const loadGatewaySettings = () =>
  call((c) => c["settings.get"]())
    .then((settings) => useGatewaySettings.setState({ settings, error: null }))
    .catch((e: unknown) =>
      useGatewaySettings.setState({ error: e instanceof Error ? e.message : String(e) }),
    );

export async function updateGatewaySettings(patch: Partial<GatewaySettings>) {
  const current = useGatewaySettings.getState().settings;
  if (!current) return;
  const settings = await call((c) => c["settings.update"]({ settings: { ...current, ...patch } }));
  useGatewaySettings.setState({ settings, error: null });
}

/** Settings → Chat copy. */
export const MID_TURN_INFO: Record<GatewaySettings["midTurn"], { label: string; detail: string }> =
  {
    steer: {
      label: "Steer",
      detail:
        "Your message joins the bot's current turn: it sees it at its next step and adjusts. Claude and Codex bots; others queue.",
    },
    queue: {
      label: "Queue",
      detail: "Your message waits until the bot finishes, then goes as its next turn.",
    },
  };

/** Settings → Permissions: add a Never ask (`allow`) or Always deny (`deny`) rule. */
export async function addPermissionRules(
  action: "allow" | "deny",
  patterns: ReadonlyArray<string>,
) {
  if (!useGatewaySettings.getState().settings) await loadGatewaySettings();
  const rules = useGatewaySettings.getState().settings?.rules ?? [];
  const added = patterns
    .map((pattern) => pattern.trim())
    .filter((p) => p && !rules.some((r) => r.action === action && r.pattern === p));
  if (!added.length) return;
  await updateGatewaySettings({
    rules: [
      ...rules,
      ...added.map((pattern) => ({ id: newId(), action, pattern, createdAt: Date.now() })),
    ],
  });
}

export async function removePermissionRule(id: string) {
  const rules = useGatewaySettings.getState().settings?.rules ?? [];
  await updateGatewaySettings({ rules: rules.filter((r) => r.id !== id) });
}
