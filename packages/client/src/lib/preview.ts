/** Convert gateway excerpts into compact, plain-text chat previews. */
export function markdownPreview(markdown: string): string {
  let fence: string | undefined;
  let hasCode = false;
  for (const line of markdown.split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = undefined;
      continue;
    }
    if (marker) {
      hasCode = true;
      fence = marker;
      // The gateway can flatten a fenced block onto one line before clipping it.
      const afterFence = line.slice(line.indexOf(marker) + marker.length);
      const closing = afterFence.indexOf(marker);
      if (closing < 0) continue;
      fence = undefined;
      const prose = afterFence.slice(closing + marker.length).trim();
      if (prose) return stripInline(prose);
      continue;
    }
    const text = stripInline(line);
    if (text) return text;
  }
  return hasCode ? "Code" : "";
}

function stripInline(line: string): string {
  return line
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-+*]\s+|\d+\.\s+)+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/`+([^`]+)`+/g, "$1")
    .replace(/(\*\*|__|~~|\*|_)(\S(?:.*?\S)?)\1/g, "$2")
    .replace(/`+/g, "")
    .trim();
}
