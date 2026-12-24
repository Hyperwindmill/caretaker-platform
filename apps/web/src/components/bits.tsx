import { ChevronsUp, ChevronUp, Minus, ChevronDown, AlertTriangle, ExternalLink, Plug, Quote as QuoteIcon, Users } from 'lucide-react';
import type { ConnectorType, Mention, Priority, Quote, TaskSource, TaskStatus } from '../api';
import { checklistProgress, initials, PRIORITY_LABELS, STATUS_COLORS, TRACKERS } from '../format';
import { mentionPattern, renderMarkdown } from '../markdown';
import { useMemo, type ReactNode } from 'react';

export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span className="badge" style={{ background: STATUS_COLORS[status] }}>
      {status}
    </span>
  );
}

/** Where something comes from: the connector's name, in its tracker's colour. */
export function SourceTag({ type, name }: { type: ConnectorType; name: string }) {
  return (
    <span className={`source-tag source-tag--${type}`}>
      <Plug size={11} /> {name}
    </span>
  );
}

/** The issue's code and state there; struck through once it is closed or gone. */
export function SourceState({ source: s, link }: { source: TaskSource; link?: boolean }) {
  const code = <span className={s.closedAt || s.missingAt ? 'source-key source-key--over' : 'source-key'}>{s.key}</span>;
  return (
    <span className="source-state">
      {link && !s.missingAt ? (
        <a href={s.url} target="_blank" rel="noreferrer" title={`Open in ${TRACKERS[s.type]}`}>
          {code} <ExternalLink size={11} />
        </a>
      ) : (
        code
      )}
      <span>{s.missingAt ? `Not found in ${TRACKERS[s.type]}` : s.state}</span>
    </span>
  );
}

const PRIORITY_ICONS = {
  urgent: AlertTriangle,
  high: ChevronsUp,
  medium: ChevronUp,
  low: ChevronDown,
  none: Minus,
} as const;

export function PriorityLabel({ priority, iconOnly }: { priority: Priority; iconOnly?: boolean }) {
  const Icon = PRIORITY_ICONS[priority];
  return (
    <span className={`priority priority--${priority}`} title={PRIORITY_LABELS[priority]}>
      <Icon size={14} />
      {!iconOnly && PRIORITY_LABELS[priority]}
    </span>
  );
}

export function Progress({ items }: { items: { status: string }[] }) {
  const { done, total } = checklistProgress(items);
  if (total === 0) return <span className="faint">—</span>;
  return (
    <span className="progress">
      <span className="progress__bar">
        <span className="progress__fill" style={{ width: `${(done / total) * 100}%`, display: 'block' }} />
      </span>
      <span className="progress__text">
        {done}/{total}
      </span>
    </span>
  );
}

export function Avatar({ name }: { name: string }) {
  let hue = 0;
  for (const c of name) hue = (hue * 31 + c.codePointAt(0)!) % 360;
  return (
    <span className="avatar" aria-hidden="true" style={{ background: `oklch(0.78 0.12 ${hue})` }}>
      {initials(name)}
    </span>
  );
}

export function GroupAvatar() {
  return (
    <span className="avatar avatar--group" role="img" aria-label="Group">
      <Users size={13} />
    </span>
  );
}

/** The message a comment answers: who wrote it and how it starts. */
export function QuoteBlock({ quote }: { quote: Quote }) {
  return (
    <span className="quote">
      <span className="quote__author">
        <QuoteIcon size={12} /> {quote.author}
      </span>
      <span className="quote__text">{quote.excerpt}</span>
    </span>
  );
}

/** Plain text with the people it calls highlighted. */
export function MentionText({ text, mentions }: { text: string; mentions: Mention[] }) {
  const pattern = mentionPattern(mentions.map((m) => m.text));
  if (!pattern) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(pattern)) {
    parts.push(text.slice(at, m.index), <span key={m.index} className="mention">{m[0]}</span>);
    at = m.index + m[0].length;
  }
  return <>{[...parts, text.slice(at)]}</>;
}

export function Markdown({ source, mentions }: { source: string; mentions?: Mention[] }) {
  const html = useMemo(() => renderMarkdown(source, mentions?.map((m) => m.text)), [source, mentions]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}
