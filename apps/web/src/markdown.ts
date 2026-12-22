import { Marked } from 'marked';

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The texts that call people in the message being rendered; rendering is synchronous. */
let calls: RegExp | null = null;

const SAFE_URL = /^(https?:|mailto:|\/|#)/i;

/**
 * Markdown for task text and timeline messages. Content comes from people and
 * agents, so raw HTML is shown as text and only http(s), mailto and relative
 * links are kept.
 */
const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    text(token) {
      if ('tokens' in token && token.tokens) return this.parser.parseInline(token.tokens);
      const html = 'escaped' in token && token.escaped ? token.text : escapeHtml(token.text);
      return calls ? html.replace(calls, '<span class="mention">$&</span>') : html;
    },
    html({ text }) {
      return escapeHtml(text);
    },
    link({ href, title, tokens }) {
      const label = this.parser.parseInline(tokens);
      if (!SAFE_URL.test(href)) return label;
      const t = title ? ` title="${escapeHtml(title)}"` : '';
      return `<a href="${escapeHtml(href)}"${t} target="_blank" rel="noopener noreferrer">${label}</a>`;
    },
    image({ href, text }) {
      if (!/^https?:/i.test(href)) return escapeHtml(text);
      return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}" loading="lazy">`;
    },
  },
});

/** `mentions` are the texts that call people ("@Ada"), shown highlighted. */
export function renderMarkdown(source: string, mentions: string[] = []): string {
  calls = mentionPattern(mentions.map(escapeHtml));
  try {
    return md.parse(source, { async: false }) as string;
  } finally {
    calls = null;
  }
}

/** Matches any of the texts, the longest first; null when there is none. */
export function mentionPattern(mentions: string[]): RegExp | null {
  if (mentions.length === 0) return null;
  const texts = [...mentions].sort((a, b) => b.length - a.length).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?:${texts.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
}
