import type { ConnectorType, Priority, TaskStatus, User } from './api';

/** What people call the trackers a connector can read. */
export const TRACKERS: Record<ConnectorType, string> = { youtrack: 'YouTrack' };

/** Status colours, the same as caretaker's task views. */
export const STATUS_COLORS: Record<TaskStatus, string> = {
  draft: '#64748b',
  planning: '#06b6d4',
  active: '#22c55e',
  reviewing: '#a855f7',
  paused: '#eab308',
  blocked: '#f97316',
  done: '#3b82f6',
};

export const STATUS_ORDER: TaskStatus[] = ['draft', 'planning', 'active', 'reviewing', 'paused', 'blocked', 'done'];

/** Work in progress, as caretaker groups it: Pause rather than Activate. */
export function isActiveLike(status: TaskStatus): boolean {
  return status === 'planning' || status === 'active' || status === 'reviewing';
}

export const PRIORITY_ORDER: Priority[] = ['urgent', 'high', 'medium', 'low', 'none'];

export const PRIORITY_LABELS: Record<Priority, string> = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'No priority',
};

export const ROLE_LABELS: Record<User['role'], string> = { admin: 'Administrator', member: 'Member', viewer: 'Viewer' };

/** "just now", "5 min ago", "3 h ago", "yesterday", else a short date. */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  const diff = (now.getTime() - then.getTime()) / 1000;
  if (diff < 45) return 'just now';
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (then.getTime() >= startOfToday) return `${Math.round(diff / 3600)} h ago`;
  if (then.getTime() >= startOfToday - 86_400_000) return 'yesterday';
  const sameYear = then.getFullYear() === now.getFullYear();
  return then.toLocaleDateString('en', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

export function fullTime(iso: string): string {
  return new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
}

/** Checklist progress as done/total, skipped items counting as done. */
export function checklistProgress(items: { status: string }[]): { done: number; total: number } {
  return {
    done: items.filter((i) => i.status === 'done' || i.status === 'skipped').length,
    total: items.length,
  };
}

/** Project slug suggestion from a name: "My API v2" → "my-api-v2". */
export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return s;
}

/** "Ada Lovelace" → "AL", for avatars. */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}
