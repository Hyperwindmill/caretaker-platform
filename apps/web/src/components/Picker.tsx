import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { PersonOption } from '../api';
import { Avatar, GroupAvatar } from './bits';
import { useSettled } from './Search';

export interface Option {
  /** A choice is neither, like "Unassigned". */
  kind: 'user' | 'group' | 'choice';
  id: string;
  name: string;
  /** Tells apart who has the same name. */
  detail?: string | null;
}

/** The email for who may read it, the groups for the others. */
export const personOption = (p: PersonOption) => ({ ...p, kind: 'user' as const, detail: p.email ?? p.groups.join(', ') });

/** Finds people, and groups, by writing: the server searches, so there can be thousands. The list opens under the box and stays. */
export function Picker<O extends Option>(props: {
  label: string;
  placeholder: string;
  /** What `find` depends on. */
  queryKey: unknown[];
  find: (q: string) => Promise<O[]>;
  /** Offered first, until something is written. */
  pinned?: O[];
  /** Why an option cannot be picked, if so. */
  taken: (option: O) => string | null;
  onPick: (option: O) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const { onPick, taken } = props;
  const id = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(!!props.autoFocus);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const q = useSettled(text.trim());
  const found = useQuery({
    queryKey: ['picker', ...props.queryKey, q],
    queryFn: () => props.find(q),
    enabled: open,
    gcTime: 0,
    placeholderData: keepPreviousData,
  });
  const pinned = (!q && props.pinned) || [];
  const options = [...pinned, ...(found.data ?? []).filter((o) => !pinned.some((p) => p.kind === o.kind && p.id === o.id))];
  // What is shown may still be about what was written before: Enter waits.
  const settled = q === text.trim() && !found.isPlaceholderData;
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (o: O | undefined) => {
    if (!o || taken(o) || props.disabled) return;
    onPick(o);
    setText('');
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length) {
      e.preventDefault();
      setActive((active + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
    } else if (e.key === 'Enter' && open) {
      // Never the form's: what is written is a search.
      e.preventDefault();
      if (settled) pick(options[active]);
    }
  };

  return (
    <div className="picker">
      <div className="search">
        <Search size={14} className="search__icon" />
        <input
          className="input"
          type="search"
          role="combobox"
          autoFocus={props.autoFocus}
          aria-label={props.label}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-activedescendant={open && options[active] ? `${id}-${active}` : undefined}
          placeholder={props.placeholder}
          maxLength={200}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
      </div>
      {open && found.error && <div className="form-error">{found.error.message}</div>}
      {open && found.data && (
        <ul id={`${id}-list`} ref={list} className="picker__list" role="listbox" aria-label={props.label}>
          {options.map((o, i) => {
            const why = taken(o);
            return (
              <li
                key={`${o.kind}:${o.id}`}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                aria-disabled={!!why}
                className="picker__item"
                onMouseMove={() => i !== active && setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o)}
              >
                {o.kind === 'group' ? <GroupAvatar /> : o.kind === 'user' ? <Avatar name={o.name} /> : <span className="avatar avatar--none" />}
                <span className="picker__name">
                  {o.name} {o.detail && <span className="faint">{o.detail}</span>}
                </span>
                {why && <span className="picker__state">{why}</span>}
              </li>
            );
          })}
          {options.length === 0 && <li className="picker__empty">Nobody matches</li>}
        </ul>
      )}
    </div>
  );
}
