import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { api, type SavedSearch, type SearchResult } from '../api';
import { MatchLine, Marked, SearchBox, useAddressSearch } from '../components/Search';
import { SavedSearchActions, SavedSearchList } from '../components/SavedSearches';
import { SourceState, SourceTag, StatusBadge } from '../components/bits';
import { fullTime, relativeTime } from '../format';

const PAGE = 30;

/** /search?q=…: every task found, with where. The address holds the search, so it can be sent. */
export function SearchPage() {
  return <Results />;
}

/** /searches/:id: a saved one. What is changed in the box stays in the address until it is saved. */
export function SavedSearchPage() {
  const id = useParams().id!;
  const saved = useQuery({ queryKey: ['search-saved', id], queryFn: () => api.savedSearch(id) });
  // Not found, or not shared with this person: the same answer.
  if (saved.error) return <div className="empty">{saved.error.message}</div>;
  return saved.data ? <Results key={id} saved={saved.data} /> : null;
}

function Results({ saved }: { saved?: SavedSearch }) {
  const { q, setQ, get, set } = useAddressSearch(
    saved ? { q: saved.query, sort: saved.sort, archived: String(saved.includeArchived) } : { sort: 'relevance', archived: 'false' },
  );
  const sort = get('sort') === 'updated' ? 'updated' : 'relevance';
  const archived = get('archived') === 'true';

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
        <h1 className="topbar__title">{saved?.name ?? 'Search'}</h1>
        <SearchBox className="search-page__box" q={q} onSearch={setQ} label="Search" autoFocus={!saved} placeholder='Words, "a phrase", -without, status:blocked' />
        <SavedSearchActions saved={saved} current={{ query: q, sort, includeArchived: archived }} works={!!q && !search.error} />
      </header>
      <div className="filters">
        <span className="muted" role="status">
          {total !== undefined && `${total} ${total === 1 ? 'task' : 'tasks'}`}
        </span>
        <div className="filters__right">
          <select className="select select--inline" aria-label="Order" value={sort} onChange={(e) => set('sort', e.target.value)}>
            <option value="relevance">Best match</option>
            <option value="updated">Last updated</option>
          </select>
          <label className="checkbox-label">
            <input type="checkbox" checked={archived} onChange={(e) => set('archived', String(e.target.checked))} />
            Show archived
          </label>
        </div>
      </div>
      <div className="content">
        {search.error ? (
          <div className="empty">{search.error.message}</div>
        ) : !q ? (
          <SavedSearchList />
        ) : total === 0 ? (
          <div className="empty">
            <div className="empty__title">Nothing found</div>
            {archived ? 'Try fewer words or filters.' : 'Try fewer words or filters, or show archived tasks.'}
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
