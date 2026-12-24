import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FolderKanban, Search, SquareKanban } from 'lucide-react';
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, type SearchMatch, type Segment } from '../api';
import { markName, matchLink, matchPlace, searchLink } from '../search';
import { StatusBadge } from './bits';

/** A value once it has stopped changing for a moment. */
export function useSettled<T>(value: T, ms = 200): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export function Marked({ text }: { text: Segment[] }) {
  return text.map((s, i) => (s.match ? <mark key={i}>{s.text}</mark> : s.text));
}

/** One place where a search was found, on one line; it opens the task there. */
export function MatchLine({ taskKey, match }: { taskKey: string; match: SearchMatch }) {
  return (
    <Link className="match" to={matchLink(taskKey, match)} onClick={(e) => e.stopPropagation()}>
      <span className="match__where">
        {matchPlace(match)}
        {match.where === 'message' && ` · #${match.n}`}
      </span>
      <span className="match__text">
        …<Marked text={match.text} />…
      </span>
    </Link>
  );
}

const RESULTS = 8;
const PLACES = 5;

/** Search from anywhere (Ctrl+K): tasks as one types, and the projects and boards to go to. */
export function SearchPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  /** Enter was pressed before the answer to what is written: it opens the first result when it comes. */
  const [eager, setEager] = useState(false);
  const typed = text.trim();
  const q = useSettled(typed);
  const search = useQuery({
    queryKey: ['search', { q, limit: RESULTS }],
    queryFn: () => api.search({ q, limit: RESULTS }),
    enabled: q.length > 1,
    placeholderData: keepPreviousData,
  });
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects });
  const boards = useQuery({ queryKey: ['boards'], queryFn: api.boards });

  const asking = typed.length > 1;
  const settled = !asking || (typed === q && !search.isPlaceholderData && !search.isPending);
  const tasks = asking ? (search.data?.results ?? []) : [];
  const places = [
    ...(projects.data ?? []).map((p) => ({ id: p.id, to: `/projects/${p.slug}`, name: p.name, icon: <FolderKanban size={14} /> })),
    ...(boards.data ?? []).map((b) => ({ id: b.id, to: `/boards/${b.id}`, name: b.name, icon: <SquareKanban size={14} /> })),
  ]
    .map((p) => ({ ...p, marked: markName(p.name, typed) }))
    .filter((p) => p.marked)
    .slice(0, PLACES);

  const items: { id: string; to: string; content: ReactNode }[] = [
    ...tasks.map(({ task, title, matches }) => {
      const why = title.some((s) => s.match) ? undefined : matches[0];
      return {
        id: task.id,
        to: matchLink(task.key, why),
        content: (
          <>
            <span className="task-key">{task.key}</span>
            <span className="palette__main">
              <span className="palette__title">
                <Marked text={title} />
              </span>
              {why && (
                <span className="palette__why">
                  {matchPlace(why)}: …<Marked text={why.text} />…
                </span>
              )}
            </span>
            <StatusBadge status={task.status} />
          </>
        ),
      };
    }),
    ...places.map((p) => ({
      id: p.id,
      to: p.to,
      content: (
        <>
          <span className="faint palette__icon">{p.icon}</span>
          <span className="palette__main">
            <Marked text={p.marked!} />
          </span>
        </>
      ),
    })),
  ];
  const total = search.data?.total ?? 0;

  const go = (to: string) => {
    onClose();
    navigate(to);
  };
  useEffect(() => {
    if (!eager || !settled) return;
    setEager(false);
    if (items[0]) go(items[0].to);
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
      e.preventDefault();
      setActive((active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if ((e.ctrlKey || e.metaKey) && typed) go(searchLink(typed));
      else if (!settled) setEager(true);
      else if (items[active]) go(items[active].to);
    }
  };

  const option = (i: number) => (
    <li
      key={items[i]!.id}
      id={`palette-${i}`}
      role="option"
      aria-selected={i === active}
      className="palette__item"
      ref={(el) => {
        if (i === active) el?.scrollIntoView({ block: 'nearest' });
      }}
      onMouseMove={() => i !== active && setActive(i)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => go(items[i]!.to)}
    >
      {items[i]!.content}
    </li>
  );

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog palette" role="dialog" aria-label="Search">
        <div className="palette__head">
          <Search size={16} className="faint" />
          <input
            className="palette__input"
            autoFocus
            role="combobox"
            aria-label="Search tasks, projects and boards"
            aria-expanded={items.length > 0}
            aria-controls="palette-results"
            aria-activedescendant={items[active] ? `palette-${active}` : undefined}
            placeholder="Search tasks, comments, projects…"
            maxLength={300}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setActive(0);
              setEager(false);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette__body">
          {asking && search.error && <div className="form-error palette__note">{search.error.message}</div>}
          <ul id="palette-results" role="listbox" aria-label="Results">
            {tasks.length > 0 && <li className="palette__group" role="presentation">Tasks</li>}
            {tasks.map((_, i) => option(i))}
            {places.length > 0 && <li className="palette__group" role="presentation">Go to</li>}
            {places.map((_, i) => option(tasks.length + i))}
          </ul>
          {asking && settled && !search.error && items.length === 0 && <p className="faint palette__note">Nothing found.</p>}
        </div>
        <div className="palette__foot">
          <span>↑↓ to move</span>
          <span>Enter to open</span>
          {typed && (
            <button onClick={() => go(searchLink(typed))}>
              Ctrl Enter for all results{asking && settled && total > tasks.length ? ` (${total})` : ''}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
