import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, type TaskLink, type TaskRelation } from '../api';
import { useSettled } from './Search';
import { StatusBadge } from './bits';

const RELATIONS: { value: TaskRelation; label: string }[] = [
  { value: 'depends_on', label: 'Depends on' },
  { value: 'required_by', label: 'Is required by' },
  { value: 'relates_to', label: 'Relates to' },
];

const MAX_RESULTS = 8;

/** The tasks linked to a task, by relation, and the field that adds one. */
export function TaskLinks({ taskKey }: { taskKey: string }) {
  const qc = useQueryClient();
  const links = useQuery({ queryKey: ['links', taskKey], queryFn: () => api.links(taskKey) });
  const onSuccess = (next: TaskLink[]) => {
    qc.setQueryData(['links', taskKey], next);
    // The other task shows the same link.
    void qc.invalidateQueries({ queryKey: ['links'] });
    void qc.invalidateQueries({ queryKey: ['messages'] });
    void qc.invalidateQueries({ queryKey: ['tasks'] });
  };
  const add = useMutation({
    mutationFn: (l: { relation: TaskRelation; key: string }) => api.linkTask(taskKey, l.relation, l.key),
    onSuccess,
  });
  const remove = useMutation({ mutationFn: (other: string) => api.unlinkTask(taskKey, other), onSuccess });
  const items = links.data ?? [];
  const error = add.error ?? remove.error ?? links.error;

  return (
    <>
      {RELATIONS.map(({ value, label }) => {
        const group = items.filter((l) => l.relation === value);
        if (group.length === 0) return null;
        return (
          <div key={value} className="links__group">
            <span className="links__relation">{label}</span>
            <ul className="links__list">
              {group.map((l) => (
                <li key={l.key}>
                  <Link to={`/tasks/${l.key}`} className="links__task">
                    <span className="task-key">{l.key}</span>
                    <span className={l.status === 'done' ? 'links__title links__title--done' : 'links__title'}>
                      {l.title}
                    </span>
                  </Link>
                  <StatusBadge status={l.status} />
                  {l.archived && <span className="faint">archived</span>}
                  <button
                    type="button"
                    className="btn btn--ghost btn--icon links__remove"
                    aria-label={`Remove the link to ${l.key}`}
                    disabled={remove.isPending}
                    onClick={() => {
                      add.reset();
                      remove.mutate(l.key);
                    }}
                  >
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <AddLink
        exclude={[taskKey, ...items.map((l) => l.key)]}
        busy={add.isPending}
        onAdd={(relation, key, done) => {
          remove.reset();
          add.mutate({ relation, key }, { onSuccess: done });
        }}
      />
      {error && (
        <div className="form-error" style={{ marginTop: 8 }}>
          {error.message}
        </div>
      )}
    </>
  );
}

/** Picks the relation, then finds the other task by key or title. */
function AddLink(props: {
  exclude: string[];
  busy: boolean;
  onAdd: (relation: TaskRelation, key: string, done: () => void) => void;
}) {
  const [relation, setRelation] = useState<TaskRelation>('depends_on');
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const q = useSettled(text.trim());
  const search = useQuery({
    // Best matches first, a key typed in full before them; the excluded ones may be among them.
    queryKey: ['search', { q, limit: MAX_RESULTS + props.exclude.length }],
    queryFn: () => api.search({ q, limit: MAX_RESULTS + props.exclude.length }),
    enabled: open && q.length > 0,
  });
  const found = (search.data?.results ?? [])
    .map((r) => r.task)
    .filter((t) => !props.exclude.includes(t.key))
    .slice(0, MAX_RESULTS);
  const showing = open && q.length > 0 && !!search.data;
  const pick = (key: string) => {
    if (!props.busy) props.onAdd(relation, key, () => setText(''));
  };

  return (
    <div className="links__add">
      <select
        className="select"
        aria-label="Relation"
        value={relation}
        onChange={(e) => setRelation(e.target.value as TaskRelation)}
      >
        {RELATIONS.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>
      <div className="links__search">
        <input
          className="input"
          role="combobox"
          aria-label="Link a task"
          aria-expanded={showing}
          aria-controls="link-results"
          aria-activedescendant={showing && found[active] ? `link-result-${found[active].key}` : undefined}
          placeholder="Link a task: type its key or title"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
            if (!showing || found.length === 0) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((active + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length);
            }
            if (e.key === 'Enter' && found[active]) {
              e.preventDefault();
              pick(found[active].key);
            }
          }}
        />
        {showing && (
          <ul className="links__results" id="link-results" role="listbox">
            {found.map((t, i) => (
              <li
                key={t.key}
                id={`link-result-${t.key}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                // Before the input's blur closes the list.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(t.key);
                }}
              >
                <span className="task-key">{t.key}</span>
                <span className="links__title">{t.title}</span>
                <StatusBadge status={t.status} />
              </li>
            ))}
            {found.length === 0 && <li className="faint">No other task matches.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
