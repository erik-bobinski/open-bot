import { markdownPreview } from "./preview.ts";

/**
 * A message in the parts someone might want to quote: its paragraphs, list items, and lines of
 * code, as they read. For a phone, where text can't be highlighted into a quote.
 */
export function messageParts(markdown: string): string[] {
  const parts: string[] = [];
  let paragraph: string[] = [];
  let code = false;
  const end = () => {
    const text = markdownPreview(paragraph.map((line) => line.trim()).join(" ")).trim();
    if (text) parts.push(text);
    paragraph = [];
  };
  for (const line of markdown.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      end();
      code = !code;
    } else if (code) {
      if (line.trim()) parts.push(line.trim());
    } else if (!line.trim() || /^\s*([-*_]\s*){3,}$/.test(line)) end();
    else {
      if (/^\s*([-*+]|\d+[.)]|#{1,6}|\||>)\s?/.test(line)) end();
      paragraph.push(line.replace(/^\s*([-*+]|\d+[.)])\s+(\[[ x]\]\s+)?/i, ""));
    }
  }
  end();
  return parts;
}
