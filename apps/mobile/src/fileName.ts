/** A file's name as it can be saved: no folders in it, not hidden, not endless. */
export function safeFileName(name: string): string {
  const clean = name
    // eslint-disable-next-line no-control-regex -- control characters are what it takes out
    .replace(/[/\\:\u0000-\u001f\u007f]+/g, "-")
    .replace(/^[.\s-]+/, "")
    .trim();
  if (clean.length <= 120) return clean || "file";
  const type = /\.[^.]{1,10}$/.exec(clean)?.[0] ?? "";
  return clean.slice(0, 120 - type.length) + type;
}
