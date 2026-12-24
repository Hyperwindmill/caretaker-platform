import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, type SearchResult } from '../api';
import { MatchLine, Marked, useSettled } from '../components/Search';
import { SourceState, SourceTag, StatusBadge } from '../components/bits';
import { fullTime, relativeTime } from '../format';

const PAGE = 30;

/** /search?q=…: every task found, with where. The address holds the search, so it can be shared. */
export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const sort = params.get('sort') === 'updated' ? 'updated' : 'relevance';
  const archived = params.get('archived') === 'true';
  const [text, setText] = useState(q);
  const settled = useSettled(text.trim(), 300);

  const set = (name: string, value: string) =>
    setParams(
      (cur) => {
        const next = new URLSearchParams(cur);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  useEffect(() => {
    // Only what was typed here: when the address changes by itself, the box follows it.
    if (settled === text.trim() && settled !== q) set('q', settled);
  }, [settled]);
  useEffect(() => setText((cur) => (cur.trim() === q ? cur : q)), [q]);

  const search = useInfiniteQuery({
    queryKey: ['search', 'page', { q, sort, archived }],
    queryFn: ({ pageParam }) => api.search({ q, sort, archived, limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (pages.length * PAGE < last.total ? pages.length * PAGE : undefined),
    enabled: !!q,
    placeholderData: keepPreviousData,
  });
  const total = q ? search.data?.pages[0]?.total : undefined;
  // A task that moved between two pages is shown once.
  const results = q ? [...new Map(search.data?.pages.flatMap((p) => p.results).map((r) => [r.task.id, r])).values()] : [];

  return (
    <>
      <header className="topbar search-page__head">
        <h1 className="topbar__title">Search</h1>
        <div className="search search-page__box">
          <Search size={14} className="search__icon" />
          <input
            className="input"
            type="search"
            autoFocus
            aria-label="Search"
            placeholder='Words, "a phrase", -without'
            maxLength={300}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      </header>
      <div className="filters">
        <span className="muted" role="status">
          {total !== undefined && `${total} ${total === 1 ? 'task' : 'tasks'}`}
        </span>
        <div className="filters__right">
          <select className="select select--inline" aria-label="Order" value={sort} onChange={(e) => set('sort', e.target.value === 'updated' ? 'updated' : '')}>
            <option value="relevance">Best match</option>
            <option value="updated">Last updated</option>
          </select>
          <label className="checkbox-label">
            <input type="checkbox" checked={archived} onChange={(e) => set('archived', e.target.checked ? 'true' : '')} />
            Show archived
          </label>
        </div>
      </div>
      <div className="content">
        {search.error ? (
          <div className="empty">{search.error.message}</div>
        ) : !q ? (
          <div className="empty">Search titles, texts, comments, plans and reviews.</div>
        ) : total === 0 ? (
          <div className="empty">
            <div className="empty__title">Nothing found</div>
            {archived ? 'Try fewer words.' : 'Try fewer words, or show archived tasks.'}
          </div>
        ) : (
          results.map((r) => <Result key={r.task.id} result={r} />)
        )}
        {search.hasNextPage && results.length > 0 && (
          <div className="search-page__more">
            <button className="btn" disabled={search.isFetchingNextPage} onClick={() => void search.fetchNextPage()}>
              Show more
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function Result({ result: { task: t, title, matches, messages } }: { result: SearchResult }) {
  const hidden = messages - matches.filter((m) => m.where === 'message').length;
  return (
    <article className={`result ${t.archived ? 'row--archived' : ''}`}>
      <div className="result__head">
        <span className="task-key">{t.key}</span>
        <Link to={`/tasks/${t.key}`} className="result__title">
          <Marked text={title} />
        </Link>
        {t.source && (
          <>
            <SourceTag type={t.source.type} name={t.source.name} />
            <SourceState source={t.source} />
          </>
        )}
        <span className="result__facts">
          <StatusBadge status={t.status} />
          <Link to={`/projects/${t.projectSlug}`} className="muted">
            {t.projectName}
          </Link>
          <span className="faint" title={fullTime(t.updatedAt)}>
            {relativeTime(t.updatedAt)}
          </span>
        </span>
      </div>
      {matches.map((m, i) => (
        <MatchLine key={i} taskKey={t.key} match={m} />
      ))}
      {hidden > 0 && (
        <p className="faint result__more">
          {hidden} more {hidden === 1 ? 'message' : 'messages'}
        </p>
      )}
    </article>
  );
}
