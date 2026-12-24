import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, type Board, type BoardColumn, type TaskStatus } from '../api';
import { STATUS_COLORS, STATUS_ORDER } from '../format';
import { Dialog } from './Dialog';

const NEW_COLUMNS: BoardColumn[] = [
  { name: 'To do', statuses: ['draft'] },
  { name: 'In progress', statuses: ['active', 'planning'] },
  { name: 'Review', statuses: ['reviewing'] },
  { name: 'Waiting', statuses: ['paused', 'blocked'] },
  { name: 'Done', statuses: ['done'] },
];

/** Creates a board, or changes one: its name, what it shows and its columns. */
export function BoardDialog({ board, onClose }: { board?: Board; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects });
  const [name, setName] = useState(board?.name ?? '');
  const [all, setAll] = useState(board?.allProjects ?? true);
  const [chosen, setChosen] = useState<string[]>(board?.projects.map((p) => p.slug) ?? []);
  const [labels, setLabels] = useState(board?.labels.join(', ') ?? '');
  const searches = useQuery({ queryKey: ['searches'], queryFn: api.savedSearches });
  const [backlog, setBacklog] = useState(board?.backlog?.id ?? '');
  // A private search that this person only reads is not theirs to link; the one already linked stays on offer.
  const linkable = searches.data?.filter((s) => s.canEdit || s.visibility === 'workspace' || s.id === board?.backlog?.id) ?? [];
  // Ids only for React: a column has none of its own.
  const [columns, setColumns] = useState(() => (board?.columns ?? NEW_COLUMNS).map((c, id) => ({ ...c, id })));

  const save = useMutation({
    mutationFn: () => {
      const input = {
        name,
        projects: all ? null : chosen,
        labels: labels.split(','),
        backlogSearchId: backlog || null,
        columns: columns.map(({ name, statuses }) => ({ name, statuses })),
      };
      return board ? api.updateBoard(board.id, input) : api.createBoard(input);
    },
    onSuccess: (saved) => {
      qc.setQueryData(['board', saved.id], saved);
      void qc.invalidateQueries({ queryKey: ['boards'] });
      void qc.invalidateQueries({ queryKey: ['cards', saved.id] });
      onClose();
      if (!board) navigate(`/boards/${saved.id}`);
    },
  });

  const change = (id: number, patch: Partial<BoardColumn>) =>
    setColumns((cur) => cur.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  /** Puts a status in a column, out of the one it was in, or takes it off the board. */
  const toggle = (id: number, status: TaskStatus) =>
    setColumns((cur) =>
      cur.map((c) => {
        const rest = c.statuses.filter((s) => s !== status);
        return { ...c, statuses: c.id === id && rest.length === c.statuses.length ? [...rest, status] : rest };
      }),
    );
  const shift = (at: number, by: number) =>
    setColumns((cur) => {
      const next = [...cur];
      next.splice(at + by, 0, ...next.splice(at, 1));
      return next;
    });
  const left = STATUS_ORDER.filter((s) => !columns.some((c) => c.statuses.includes(s)));
  const incomplete = columns.length === 0 || columns.some((c) => !c.name.trim() || c.statuses.length === 0);

  return (
    <Dialog
      title={board ? 'Edit board' : 'New board'}
      wide
      onClose={onClose}
      onSubmit={() => save.mutate()}
      submitLabel={board ? 'Save' : 'Create board'}
      busy={save.isPending || !name.trim() || incomplete || (!all && !chosen.length && !board)}
      error={save.error?.message}
    >
      <label className="field">
        <span className="field__label">Name</span>
        <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        {!board && <span className="field__hint">Only you see it until you share it.</span>}
      </label>
      <div className="row-2">
        <div className="field">
          <span className="field__label">Projects</span>
          <select className="select" aria-label="Projects" value={all ? 'all' : 'some'} onChange={(e) => setAll(e.target.value === 'all')}>
            <option value="all">All projects</option>
            <option value="some">Only these</option>
          </select>
          {!all && (
            <div className="board-edit__projects">
              {projects.data?.map((p) => (
                <label key={p.id} className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={chosen.includes(p.slug)}
                    onChange={(e) => setChosen((cur) => (e.target.checked ? [...cur, p.slug] : cur.filter((s) => s !== p.slug)))}
                  />
                  {p.name}
                </label>
              ))}
            </div>
          )}
          <span className="field__hint">Each person finds only the tasks of the projects they see.</span>
        </div>
        <label className="field">
          <span className="field__label">Labels</span>
          <input className="input" placeholder="Any" value={labels} onChange={(e) => setLabels(e.target.value)} />
          <span className="field__hint">Separated by commas: tasks with at least one of them.</span>
        </label>
      </div>
      <label className="field">
        <span className="field__label">Backlog</span>
        <select className="select" value={backlog} onChange={(e) => setBacklog(e.target.value)}>
          <option value="">None</option>
          {!linkable.some((s) => s.id === board?.backlog?.id) && board?.backlog && <option value={board.backlog.id}>{board.backlog.name}</option>}
          {linkable.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <span className="field__hint">
          {searches.data && linkable.length === 0
            ? 'It comes from a saved search: write one in Search, such as milestone:none, and save it.'
            : 'The draft tasks that this saved search finds wait there, off the columns, until someone starts them. Who sees the board sees the search too.'}
        </span>
      </label>
      <div className="field" style={{ marginBottom: 0 }}>
        <span className="field__label">Columns</span>
        <div className="list">
          {columns.map((c, i) => (
            <div key={c.id} className="list__row board-edit__column">
              <div className="board-edit__name">
                <input
                  className="input"
                  aria-label={`Name of column ${i + 1}`}
                  placeholder="Name"
                  value={c.name}
                  onChange={(e) => change(c.id, { name: e.target.value })}
                />
                <button type="button" className="btn btn--ghost btn--icon" aria-label={`Move ${c.name} before`} disabled={i === 0} onClick={() => shift(i, -1)}>
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--icon"
                  aria-label={`Move ${c.name} after`}
                  disabled={i === columns.length - 1}
                  onClick={() => shift(i, 1)}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--icon btn--danger"
                  aria-label={`Remove ${c.name}`}
                  onClick={() => setColumns((cur) => cur.filter((x) => x.id !== c.id))}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="board-edit__statuses">
                {STATUS_ORDER.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`filter-chip ${c.statuses.includes(s) ? 'filter-chip--on' : ''}`}
                    aria-pressed={c.statuses.includes(s)}
                    onClick={() => toggle(c.id, s)}
                  >
                    <span className="filter-chip__dot" style={{ background: STATUS_COLORS[s] }} />
                    {s}
                  </button>
                ))}
              </div>
              {c.statuses.length > 1 && (
                <label className="board-edit__drop">
                  A card dropped here becomes
                  <select
                    className="select select--inline"
                    value={c.statuses[0]}
                    onChange={(e) => {
                      const first = e.target.value as TaskStatus;
                      change(c.id, { statuses: [first, ...c.statuses.filter((s) => s !== first)] });
                    }}
                  >
                    {STATUS_ORDER.filter((s) => c.statuses.includes(s)).map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          ))}
        </div>
        <div className="board-edit__foot">
          <button
            type="button"
            className="btn btn--sm"
            disabled={columns.length >= STATUS_ORDER.length}
            onClick={() => setColumns((cur) => [...cur, { id: Math.max(-1, ...cur.map((c) => c.id)) + 1, name: '', statuses: [] }])}
          >
            <Plus size={12} /> Add column
          </button>
          <span className="field__hint">
            {left.length ? `Not on the board: ${left.join(', ')}.` : 'A status is in one column: choosing it elsewhere moves it.'}
          </span>
        </div>
      </div>
    </Dialog>
  );
}
