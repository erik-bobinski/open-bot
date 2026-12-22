export interface MentionToken {
  /** Where the @ is. */
  readonly start: number;
  /** What's typed after it, up to the caret. */
  readonly query: string;
}

/** The @mention being typed at the caret, if any: `@` at a word's start and up to 40 characters. */
export function mentionToken(text: string, caret: number): MentionToken | null {
  const typed = /(?:^|[\s("'])@([^\n@]{0,40})$/.exec(text.slice(0, caret))?.[1];
  return typed === undefined ? null : { start: caret - typed.length - 1, query: typed };
}
