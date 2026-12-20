import { ChevronsUp, ChevronUp, Minus, ChevronDown, AlertTriangle } from 'lucide-react';
import type { Priority, TaskStatus } from '../api';
import { checklistProgress, PRIORITY_LABELS, STATUS_COLORS } from '../format';
import { renderMarkdown } from '../markdown';
import { useMemo } from 'react';

export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span className="badge" style={{ background: STATUS_COLORS[status] }}>
      {status}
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

export function Markdown({ source }: { source: string }) {
  const html = useMemo(() => renderMarkdown(source), [source]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}
