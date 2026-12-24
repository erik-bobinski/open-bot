/** Plain text in parts: what's an address in it, and the rest. */
export function linkParts(text: string): Array<{ readonly text: string; readonly url?: string }> {
  const parts: Array<{ text: string; url?: string }> = [];
  let end = 0;
  for (const match of text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"]+/gi)) {
    let link = match[0].replace(/[.,;:!?'*_~]+$/, "");
    // A bracket closes what it was opened in: "(see https://example.com/a_(b))".
    while (/[)\]]$/.test(link) && !balanced(link)) link = link.slice(0, -1);
    link = link.replace(/[.,;:!?]+$/, "");
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: link, url: /^http/i.test(link) ? link : `https://${link}` });
    end = match.index + link.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

const count = (text: string, char: string) => text.split(char).length;
const balanced = (link: string) =>
  link.endsWith(")") ? count(link, "(") >= count(link, ")") : count(link, "[") >= count(link, "]");
