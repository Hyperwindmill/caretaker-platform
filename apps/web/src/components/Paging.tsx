import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useSettled } from './Search';

const PAGE_SIZE = 50;

/** A long list's search, menus and page, kept in the page's address. Any change but the page's own goes back to the first. */
export function useListAddress() {
  const [params, setParams] = useSearchParams();
  const get = (name: string) => params.get(name) ?? '';
  const set = (name: string, value: string) =>
    setParams(
      (cur) => {
        const next = new URLSearchParams(cur);
        next.delete('page');
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: name !== 'page' },
    );
  return { get, set, page: Math.max(1, Math.trunc(Number(get('page'))) || 1), setPage: (n: number) => set('page', n > 1 ? String(n) : '') };
}

/** The box that searches a long list, once the writing pauses. */
export function ListSearch({ q, onSearch, label }: { q: string; onSearch: (q: string) => void; label: string }) {
  const [text, setText] = useState(q);
  const settled = useSettled(text.trim(), 250);
  const sent = useRef(q);
  useEffect(() => {
    if (settled === sent.current) return;
    sent.current = settled;
    onSearch(settled);
  }, [settled]);
  useEffect(() => {
    // Changed elsewhere, as by going back.
    if (q === sent.current) return;
    sent.current = q;
    setText(q);
  }, [q]);
  return (
    <div className="search">
      <Search size={14} className="search__icon" />
      <input
        className="input"
        type="search"
        aria-label={label}
        placeholder={label}
        maxLength={200}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </div>
  );
}

/** Which rows of how many are shown, and the way to the others. */
export function Pager({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  const last = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // The last row of the last page went away, or the address says too much.
  useEffect(() => {
    if (page > last) onPage(last);
  }, [page, last]);
  if (total === 0) return null;
  return (
    <nav className="pager" aria-label="Pages">
      <span>
        {last === 1 ? total : `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total}`}
        {last === 1 && ' in all'}
      </span>
      {last > 1 && (
        <>
          <button type="button" className="btn btn--sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            Previous
          </button>
          <button type="button" className="btn btn--sm" disabled={page >= last} onClick={() => onPage(page + 1)}>
            Next
          </button>
        </>
      )}
    </nav>
  );
}
