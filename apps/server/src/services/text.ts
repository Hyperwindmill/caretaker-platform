/** Longest piece of a message shown in a quote or in the inbox. */
export const EXCERPT_CHARS = 280;

/** A Markdown text on one line, without its most common marks. */
export function plain(markdown: string): string {
  return markdown
    .replace(/^\s*(```|~~~).*$/gm, '')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!~>|])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The start of a Markdown text on one line. */
export function excerpt(markdown: string, max = EXCERPT_CHARS): string {
  const line = plain(markdown.slice(0, max * 8));
  return line.length > max ? `${line.slice(0, max).trimEnd()}…` : line;
}
