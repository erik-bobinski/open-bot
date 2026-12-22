import type { ToolKind } from "@open-bot/contracts";
import { useCallback, useSyncExternalStore } from "react";

/** What a bot can be busy with, as far as its status line tells them apart. */
export type Work =
  | ToolKind
  | "thinking"
  | "writing"
  | "computer"
  | "secret"
  | "card"
  | "react"
  | "vault"
  | "cron"
  | "askBot"
  | "bots"
  | "newBot"
  | "group"
  | "remember"
  | "memorize";

/** In plain words: for screen readers, tooltips and details. */
export const PLAIN: Readonly<Record<Work, string>> = {
  thinking: "Thinking",
  writing: "Writing",
  command: "Running a command",
  file: "Editing files",
  mcp: "Using a tool",
  web: "Searching the web",
  agent: "Handing off to a helper",
  other: "Working on it",
  computer: "Working on your computer",
  secret: "Waiting for you",
  card: "Making a card",
  react: "Reacting",
  vault: "Checking the vault",
  cron: "Setting up a cron",
  askBot: "Asking a teammate",
  bots: "Checking teammates",
  newBot: "Making a new bot",
  group: "Setting up a group chat",
  remember: "Remembering",
  memorize: "Saving to memory",
};

/**
 * The same, for fun. A line should still suit the work it stands for, fit a phone (34 characters),
 * and never read like something went wrong or like a real action the bot isn't taking.
 * Nothing here: it's always said plainly.
 */
export const WITTY: Readonly<Record<Work, ReadonlyArray<string>>> = {
  thinking: [
    "Consulting the rubber duck",
    "Herding thoughts",
    "Connecting the dots",
    "Staring out the window",
    "Warming up the brain cells",
    "Thinking outside the chat box",
    "Waiting for the eureka moment",
    "Putting on the thinking cap",
    "Doing mental gymnastics",
    "Shaking the magic 8-ball",
    "Running it past the committee",
    "Chewing on it",
    "Letting it simmer",
    "Gazing into the middle distance",
    "Untangling the yarn",
    "Overthinking it, just a little",
    "Asking the inner monologue",
    "Reticulating splines",
    "Sharpening the pencil",
    "Making it make sense",
    "Buffering brilliance",
    "Winning an argument with myself",
    "Brewing an idea",
    "Polishing the crystal ball",
    "Boarding a train of thought",
    "Taking the scenic route",
    "Dusting off an idea",
    "Tilting head slightly",
    "Hmm-ing professionally",
    "Stroking an imaginary beard",
  ],
  writing: [
    "Finding the right words",
    "Typing with both paws",
    "Dotting the i's",
    "Crossing the t's",
    "Clacking away",
    "Adding a tasteful comma",
    "Putting it nicely",
    "Making it rhyme, then undoing it",
    "Resisting an exclamation mark",
  ],
  command: [
    "Poking the terminal",
    "Typing like a movie hacker",
    "Asking the shell nicely",
    "Whispering to the command line",
    "Pressing Enter with confidence",
    "Talking to the machine",
    "Watching text scroll by",
    "Speaking fluent terminal",
    "Making the cursor blink faster",
  ],
  file: [
    "Shuffling the paperwork",
    "Moving the commas around",
    "Editing with intent",
    "Getting out the red pen",
    "Rearranging the letters",
    "Performing file surgery",
    "Scribbling in the margins",
    "Straightening the pages",
  ],
  mcp: [
    "Rummaging in the toolbox",
    "Picking the right tool",
    "Reaching for the good tool",
    "Pushing all the right buttons",
    "Using the fancy tool",
    "Reading the tool's manual",
  ],
  web: [
    "Asking the internet",
    "Down a rabbit hole",
    "Opening one more tab",
    "Surfing the web like it's 1999",
    "Dodging cookie banners",
    "Braving page two of the results",
    "Separating facts from forums",
    "Reading past the headline",
  ],
  agent: [
    "Calling for backup",
    "Sending in the interns",
    "Delegating like a boss",
    "Assembling the team",
    "Passing the baton",
    "Cloning myself, briefly",
  ],
  other: [
    "Doing the thing",
    "Making it happen",
    "Turning the crank",
    "Pulling some levers",
    "Busy being useful",
    "Elbow-deep in it",
    "Rolling up sleeves",
  ],
  computer: [
    "Wiggling the mouse",
    "Hunting for the right button",
    "Looking for the any key",
    "Squinting at the screen",
    "Moving the cursor with purpose",
    "Paws on the keyboard",
    "Clicking with conviction",
  ],
  secret: [],
  card: [
    "Gluing on the glitter",
    "Getting out the craft supplies",
    "Coloring inside the lines",
    "Cutting out a card",
  ],
  react: ["Picking the perfect emoji", "Making a face", "Emoting"],
  vault: [
    "Jingling the keys",
    "Spinning the vault dial",
    "Finding the right key",
    "Checking under the doormat",
  ],
  cron: ["Winding the alarm clock", "Penciling it in", "Teaching the clock a new trick"],
  askBot: [
    "Tapping a teammate's shoulder",
    "Phoning a friend",
    "Passing a note in class",
    "Getting a second opinion",
  ],
  bots: ["Taking attendance", "Doing a roll call", "Seeing who's around"],
  newBot: [
    "Hatching a new bot",
    "Assembling a new friend",
    "Growing the family",
    "Writing a tiny job description",
  ],
  group: ["Rounding everyone up", "Pulling up some chairs", "Getting everyone in one room"],
  remember: [
    "Digging through the memory box",
    "Flipping through old notes",
    "Checking the diary",
    "Having it on the tip of my tongue",
  ],
  memorize: [
    "Making a mental note",
    "Writing it on a sticky note",
    "Tying a string around a finger",
    "Filing that away",
  ],
};

/** How long a line stays before the next one, while the work goes on. */
export const PHRASE_MS = 8000;

const hash = (text: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
};

/**
 * A line for this work: the pool shuffled by `seed` (the turn), at `step`. Random from turn to
 * turn, yet the sidebar and the chat say the same thing, and none comes back until all had a go.
 */
export function wittyPhrase(work: Work, seed: string, step: number): string {
  const pool = WITTY[work]
    .map((text) => ({ text, at: hash(seed + text) }))
    .sort((a, b) => a.at - b.at);
  return pool[step % pool.length]?.text ?? PLAIN[work];
}

/** How many lines ago work that began at `since` had its first. */
export const phraseStep = (since: number, now: number): number =>
  Math.max(0, Math.floor((now - since) / PHRASE_MS));

/** `phraseStep` now, re-rendering when the next line is due. Null: nothing is going on. */
export function usePhraseStep(since: number | null): number {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (since === null) return () => {};
      let timer: ReturnType<typeof setTimeout>;
      const wait = () => {
        const now = Date.now();
        const next = since + (phraseStep(since, now) + 1) * PHRASE_MS;
        timer = setTimeout(() => {
          changed();
          wait();
        }, next - now);
      };
      wait();
      return () => clearTimeout(timer);
    },
    [since],
  );
  const read = () => (since === null ? 0 : phraseStep(since, Date.now()));
  return useSyncExternalStore(subscribe, read, read);
}
