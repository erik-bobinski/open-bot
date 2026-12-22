import * as Schema from "effect/Schema";

/**
 * "The bot's computer": the gateway host's live desktop (Hyprland) plus shells.
 * You can watch it live, take control of it and hand it back.
 */
export const Display = Schema.Struct({
  name: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  focused: Schema.Boolean,
});
export type Display = typeof Display.Type;

/** Apps the computer view's Open menu can start (the gateway picks what's installed). */
export const LaunchApp = Schema.Literals(["browser", "files", "terminal"]);
export type LaunchApp = typeof LaunchApp.Type;

export const ComputerInfo = Schema.Struct({
  hostname: Schema.String,
  displays: Schema.Array(Display),
  canCapture: Schema.Boolean,
  canControl: Schema.Boolean,
  canTerminal: Schema.Boolean,
  /** Why capture/control is unavailable, if it is. */
  detail: Schema.String,
  /** What the Open menu offers here (absent from older gateways). */
  apps: Schema.optionalKey(Schema.Array(LaunchApp)),
});
export type ComputerInfo = typeof ComputerInfo.Type;

export const ScreenRequest = Schema.Struct({
  /** A bot's own desktop (its id); absent = the host's live desktop. */
  desktop: Schema.optionalKey(Schema.String),
  display: Schema.NullOr(Schema.String),
  intervalMs: Schema.Finite,
  /** 0.1 – 1. Frames are scaled on the host before encoding. */
  scale: Schema.Finite,
  quality: Schema.Finite,
});
export type ScreenRequest = typeof ScreenRequest.Type;

export const ScreenFrame = Schema.Struct({
  display: Schema.String,
  /** Logical size of the captured display; input coordinates use this space. */
  width: Schema.Finite,
  height: Schema.Finite,
  mime: Schema.String,
  /** Base64 image bytes. */
  data: Schema.String,
  at: Schema.Finite,
});
export type ScreenFrame = typeof ScreenFrame.Type;

export const MouseButton = Schema.Literals(["left", "right", "middle"]);
export type MouseButton = typeof MouseButton.Type;

/** Coordinates are display-local pixels in the frame's `width`/`height` space. */
export const InputAction = Schema.Union([
  Schema.TaggedStruct("Move", { display: Schema.String, x: Schema.Finite, y: Schema.Finite }),
  Schema.TaggedStruct("Click", {
    display: Schema.String,
    x: Schema.Finite,
    y: Schema.Finite,
    button: MouseButton,
    double: Schema.Boolean,
  }),
  /** Scrolls at a position when given (moves the pointer first); otherwise wherever the pointer is. */
  Schema.TaggedStruct("Scroll", {
    /** Wheel lines; positive scrolls down (content moves up). */
    dy: Schema.Finite,
    display: Schema.NullOr(Schema.String),
    x: Schema.NullOr(Schema.Finite),
    y: Schema.NullOr(Schema.Finite),
  }),
  Schema.TaggedStruct("Type", { text: Schema.String }),
  /** e.g. "Return", "ctrl+l", "super+Return", "alt+Tab". xkb keysym names. */
  Schema.TaggedStruct("Key", { combo: Schema.String }),
  /**
   * Raw pointer button press/release at a position: what makes drags work (select text,
   * move windows with super+drag, drag files). Pair with `Move` while the button is held.
   */
  Schema.TaggedStruct("Button", {
    display: Schema.String,
    x: Schema.Finite,
    y: Schema.Finite,
    button: MouseButton,
    down: Schema.Boolean,
  }),
  /** Raw key press/release by Linux evdev keycode — mirrors a physical keyboard exactly. */
  Schema.TaggedStruct("KeyCode", { code: Schema.Finite, down: Schema.Boolean }),
  /** Release every key and button this gateway is holding (control ended, window blurred). */
  Schema.TaggedStruct("ReleaseAll", {}),
]);
export type InputAction = typeof InputAction.Type;

export const TerminalOpen = Schema.Struct({
  cols: Schema.Finite,
  rows: Schema.Finite,
  cwd: Schema.NullOr(Schema.String),
});
export type TerminalOpen = typeof TerminalOpen.Type;

export const TerminalEvent = Schema.Union([
  Schema.TaggedStruct("Started", { terminalId: Schema.String, shell: Schema.String }),
  Schema.TaggedStruct("Output", { data: Schema.String }),
  Schema.TaggedStruct("Exited", { exitCode: Schema.Finite }),
]);
export type TerminalEvent = typeof TerminalEvent.Type;
