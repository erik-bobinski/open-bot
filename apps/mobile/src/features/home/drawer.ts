/** The chat list as a drawer beside the chat: what decides how it moves, apart from drawing it. */

/** How much of the chat stays in view. */
const LEFT_OVER = 82;
/** On a wide screen the list doesn't get wider than on a phone. */
const WIDEST = 360;
export const drawerWidth = (screen: number): number => Math.min(screen - LEFT_OVER, WIDEST);

/** From here to the screen's edge, a swipe is for the drawer whatever it's on. */
export const EDGE = 30;

/**
 * Whose a swipe to the right is. On a message it replies to it; from the edge, and anywhere else, it
 * opens the drawer. A long message leaves no room beside it, which is what the edge is for.
 */
export function swipeRight(startX: number, onMessage: boolean): "reply" | "drawer" {
  "worklet";
  return onMessage && startX >= EDGE ? "reply" : "drawer";
}

/** Faster than this (points a second) is a flick: it goes where it's going, however far it got. */
const FLICK = 450;
/** Slower, it's how far it would still have got in this long, in seconds. */
const CARRIES_ON = 0.2;

/** Where the drawer goes when it's let go: open, or closed. */
export function settles(at: { x: number; width: number; velocity: number }): boolean {
  "worklet";
  return Math.abs(at.velocity) > FLICK
    ? at.velocity > 0
    : at.x + at.velocity * CARRIES_ON > at.width / 2;
}

/** How long the rest of the way takes: 0.3 s for all of it, and never so little that it jumps. */
export function restOfTheWay(from: number, to: number, width: number): number {
  "worklet";
  return Math.max(120, Math.min(300, (Math.abs(to - from) / width) * 300));
}

interface Chat {
  readonly id: string;
  readonly unread: boolean;
  readonly muted: boolean;
}
/** Whether to say on the chat that there's something to read in another one. */
export const othersUnread = (chats: ReadonlyArray<Chat>, open: string | null): boolean =>
  chats.some((chat) => chat.unread && !chat.muted && chat.id !== open);
