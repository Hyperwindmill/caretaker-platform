import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Bookmark, FolderKanban, Search, SquareKanban } from 'lucide-react';
import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, type SearchMatch, type Segment } from '../api';
import { filterValues, fold, markName, matchLink, matchPlace, searchLink, suggest, withFilter, type FilterName, type Suggestions } from '../search';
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

/** What could follow in a search being written. */
function useSuggestions(text: string, enabled: boolean): Suggestions {
  const options = useQuery({ queryKey: ['search-filters'], queryFn: api.searchFilters, enabled, staleTime: 30_000 });
  return enabled ? suggest(text, options.data ?? {}) : { unfinished: false, items: [] };
}

/**
 * The search in the page's address (?q=): it survives a reload, and can be
 * shared. `base` is what the page shows with nothing there, as a saved search
 * does: only what differs from it is written.
 */
export function useAddressSearch(base: Record<string, string> = {}) {
  const [params, setParams] = useSearchParams();
  const get = (name: string) => params.get(name) ?? base[name] ?? '';
  const set = (name: string, value: string) =>
    setParams(
      (cur) => {
        const next = new URLSearchParams(cur);
        if (value === (base[name] ?? '')) next.delete(name);
        else next.set(name, value);
        return next;
      },
      { replace: true },
    );
  return { q: get('q'), setQ: (q: string) => set('q', q), get, set };
}

/** The box that searches a page, suggesting filters. `q` is what the page shows; it changes once the writing pauses. */
export function SearchBox(props: { q: string; onSearch: (q: string) => void; label: string; placeholder: string; className?: string; autoFocus?: boolean }) {
  const { q, onSearch } = props;
  const id = useId();
  const [text, setText] = useState(q);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const { items, unfinished } = useSuggestions(text, open);
  // A filter begun is not searched yet; the first value that fits is a Tab or Enter away.
  const at = active < 0 && unfinished ? 0 : active;
  const typed = text.trim();
  const settled = useSettled(typed, 250);
  const sent = useRef(q);
  useEffect(() => {
    if (settled !== typed || unfinished || settled === sent.current) return;
    sent.current = settled;
    onSearch(settled);
  });
  useEffect(() => {
    // Changed elsewhere: by a menu of the page, or by going back.
    if (q === sent.current) return;
    sent.current = q;
    setText(q);
  }, [q]);

  const write = (next: string) => {
    setText(next);
    setActive(-1);
    setOpen(true);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || items.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(e.key === 'ArrowDown' ? (at + 1) % items.length : at <= 0 ? items.length - 1 : at - 1);
    } else if (e.key === 'Enter' && items[at]) {
      e.preventDefault();
      write(items[at].text);
    } else if (e.key === 'Tab' && !e.shiftKey && typed) {
      e.preventDefault();
      write(items[Math.max(at, 0)]!.text);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className={`search ${props.className ?? ''}`}>
      <Search size={14} className="search__icon" />
      <input
        className="input"
        type="search"
        role="combobox"
        autoFocus={props.autoFocus}
        aria-label={props.label}
        aria-expanded={items.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={items[at] ? `${id}-${at}` : undefined}
        placeholder={props.placeholder}
        maxLength={300}
        value={text}
        onChange={(e) => write(e.target.value)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {items.length > 0 && (
        <ul id={`${id}-list`} className="suggestions" role="listbox" aria-label="Filters">
          {items.map((s, i) => (
            <li
              key={s.label}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === at}
              className="suggestions__item"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => write(s.text)}
            >
              <span>{s.label}</span>
              {s.hint && <span className="faint">{s.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A menu that writes one filter of the search, and shows what is written there. Values as `filterName` gives them. */
export function FilterSelect(props: {
  q: string;
  onChange: (q: string) => void;
  field: FilterName;
  label: string;
  any: string;
  options: { value: string; label: string }[];
}) {
  const { q, field, options } = props;
  const plain = (v: string) => fold(v.replaceAll('"', ''));
  const written = filterValues(q, field);
  const chosen = written.length === 1 ? options.find((o) => plain(o.value) === plain(written[0]!)) : undefined;
  const other = written.length > 0 && !chosen;
  return (
    <select
      className="select select--inline"
      aria-label={props.label}
      value={chosen?.value ?? (other ? '\n' : '')}
      onChange={(e) => props.onChange(withFilter(q, field, e.target.value ? [e.target.value] : []))}
    >
      <option value="">{props.any}</option>
      {other && <option value={'\n'}>{written.join(', ')}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

const RESULTS = 8;
const PLACES = 5;

/** Search from anywhere (Ctrl+K): tasks as one types, and the projects, boards and saved searches to go to. */
export function SearchPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  /** Enter was pressed before the answer to what is written: it opens the first result when it comes. */
  const [eager, setEager] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const typed = text.trim();
  const { items: filters, unfinished } = useSuggestions(text, true);
  const q = useSettled(typed);
  const search = useQuery({
    queryKey: ['search', { q, limit: RESULTS }],
    queryFn: () => api.search({ q, limit: RESULTS }),
    // `q` lags behind: right after a filter's value is picked it is still the piece of it that was typed.
    enabled: q === typed && q.length > 1 && !unfinished,
    placeholderData: keepPreviousData,
  });
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects });
  const boards = useQuery({ queryKey: ['boards'], queryFn: api.boards });
  const saved = useQuery({ queryKey: ['searches'], queryFn: api.savedSearches });

  const asking = typed.length > 1 && !unfinished;
  const settled = !asking || (typed === q && !search.isPlaceholderData && !search.isPending);
  const tasks = asking ? (search.data?.results ?? []) : [];
  const places = [
    ...(projects.data ?? []).map((p) => ({ id: p.id, to: `/projects/${p.slug}`, name: p.name, icon: <FolderKanban size={14} /> })),
    ...(boards.data ?? []).map((b) => ({ id: b.id, to: `/boards/${b.id}`, name: b.name, icon: <SquareKanban size={14} /> })),
    ...(saved.data ?? []).map((s) => ({ id: s.id, to: `/searches/${s.id}`, name: s.name, icon: <Bookmark size={14} /> })),
  ]
    .map((p) => ({ ...p, marked: markName(p.name, typed) }))
    .filter((p) => p.marked)
    .slice(0, PLACES);

  const suggested = filters.map((s) => ({
    id: `filter ${s.label}`,
    text: s.text,
    content: (
      <>
        <span className="palette__main">{s.label}</span>
        {s.hint && <span className="faint">{s.hint}</span>}
      </>
    ),
  }));
  // The values of a filter come first: Enter writes one. The names of filters come last.
  const items: ({ id: string; content: ReactNode } & ({ to: string } | { text: string }))[] = [
    ...(unfinished ? suggested : []),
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
    ...(unfinished ? [] : suggested),
  ];
  const total = search.data?.total ?? 0;
  const found = tasks.length + places.length;
  const groups: [name: string, from: number, count: number][] = [
    ...(unfinished ? [['Values', 0, suggested.length] as [string, number, number]] : []),
    ['Tasks', unfinished ? suggested.length : 0, tasks.length],
    ['Go to', (unfinished ? suggested.length : 0) + tasks.length, places.length],
    ...(unfinished ? [] : [['Filters', found, suggested.length] as [string, number, number]]),
  ];

  const go = (to: string) => {
    onClose();
    navigate(to);
  };
  const write = (next: string) => {
    setText(next);
    setActive(0);
    setEager(false);
  };
  const choose = (item: (typeof items)[number]) => {
    if ('to' in item) go(item.to);
    else {
      write(item.text);
      input.current?.focus();
    }
  };
  useEffect(() => {
    if (!eager || !settled) return;
    setEager(false);
    if (tasks.length || places.length) choose(items[0]!);
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
      e.preventDefault();
      setActive((active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
    } else if (e.key === 'Tab' && !e.shiftKey && typed && suggested.length) {
      e.preventDefault();
      choose(suggested.find((s) => s.id === items[active]?.id) ?? suggested[0]!);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if ((e.ctrlKey || e.metaKey) && typed) go(searchLink(typed));
      else if (!settled && active === 0) setEager(true);
      else if (items[active]) choose(items[active]);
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
      onClick={() => choose(items[i]!)}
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
            ref={input}
            autoFocus
            role="combobox"
            aria-label="Search tasks, projects and boards"
            aria-expanded={items.length > 0}
            aria-controls="palette-results"
            aria-activedescendant={items[active] ? `palette-${active}` : undefined}
            placeholder="Search tasks, comments, projects…"
            maxLength={300}
            value={text}
            onChange={(e) => write(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette__body">
          {asking && settled && search.error && <div className="form-error palette__note">{search.error.message}</div>}
          <ul id="palette-results" role="listbox" aria-label="Results">
            {groups.map(([name, from, count]) => (
              <Fragment key={name}>
                {count > 0 && <li className="palette__group" role="presentation">{name}</li>}
                {items.slice(from, from + count).map((_, i) => option(from + i))}
              </Fragment>
            ))}
          </ul>
          {asking && settled && !search.error && found === 0 && <p className="faint palette__note">Nothing found.</p>}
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
