/**
 * Who may act on which desktop (docs/bot-desktops.md, phase 3). In-process state, shared by the
 * gateway's routes and the orchestrator.
 * - My desktop (the host's live one) is held by one bot at a time. The hold ends with the bot's
 *   turn, or after HOLD_MS without actions, so a crashed bot can't keep it.
 * - Take control pauses bots on that desktop (a bot's own, keyed by its id, or "mine") until the
 *   user is done. Apps renew it while in control; it lapses after CONTROL_MS without renewal.
 */
export const HOLD_MS = 60_000;
export const CONTROL_MS = 60_000;
export const MINE = "mine";

let mineHolder: { botId: string; at: number } | null = null;
const userControl = new Map<string, number>(); // desktop key → expiry

export function setUserControl(desktop: string, active: boolean, now = Date.now()) {
  if (active) userControl.set(desktop, now + CONTROL_MS);
  else userControl.delete(desktop);
}

export function userControls(desktop: string, now = Date.now()): boolean {
  const until = userControl.get(desktop);
  if (until === undefined) return false;
  if (until > now) return true;
  userControl.delete(desktop);
  return false;
}

export type Acquire = { readonly ok: true } | { readonly ok: false; readonly heldBy: string };

/** A bot about to act on My desktop: take or refresh the hold, unless another bot has it. */
export function acquireMine(botId: string, now = Date.now()): Acquire {
  if (mineHolder && mineHolder.botId !== botId && now - mineHolder.at < HOLD_MS)
    return { ok: false, heldBy: mineHolder.botId };
  mineHolder = { botId, at: now };
  return { ok: true };
}

/** The bot's turn ended: it lets go of My desktop. */
export function releaseBot(botId: string) {
  if (mineHolder?.botId === botId) mineHolder = null;
}

/** Why a bot may not act on `desktop` right now, or null if it may. */
export function refusal(
  botId: string,
  desktop: string,
  nameOf: (botId: string) => string,
  now = Date.now(),
): string | null {
  if (userControls(desktop, now))
    return "The user has taken control of this desktop. Wait until they're done, then take a fresh screenshot; or carry on with something else.";
  if (desktop === MINE) {
    const got = acquireMine(botId, now);
    if (!got.ok)
      return `The user's desktop is in use by ${nameOf(got.heldBy)}. Try again in a minute, or carry on with something else.`;
  }
  return null;
}

/** Tests only. */
export function resetLocks() {
  mineHolder = null;
  userControl.clear();
}
