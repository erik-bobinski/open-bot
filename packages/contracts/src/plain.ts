/** One line of a Markdown message as it reads, without its marks. */
export const plainLine = (line: string): string =>
  line
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-+*]\s+|\d+\.\s+)+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/`+([^`]+)`+/g, "$1")
    .replace(/(\*\*|__|~~|\*|_)(\S(?:.*?\S)?)\1/g, "$2")
    .replace(/`+/g, "")
    .trim();
