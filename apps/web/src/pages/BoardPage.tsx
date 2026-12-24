import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Globe, Lock, Pencil, Plus, Server, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type Board, type BoardCards, type Milestone, type Task } from '../api';
import { lanesOf, moveToLane, place, stuck, type Lane, type Move } from '../board';
import { AccessDialog } from '../components/AccessDialog';
import { Avatar, PriorityLabel, Progress, SourceState, SourceTag, StatusBadge } from '../components/bits';
import { MatchLine, SearchBox, useAddressSearch } from '../components/Search';
import { filterName, filterValues, fold, searchLink, withFilter } from '../search';
import { MilestoneChip } from '../components/Milestones';
import { PersonMenu } from '../components/PersonMenu';
import type { Option } from '../components/Picker';
import { BoardDialog } from '../components/BoardDialog';
import { STATUS_COLORS } from '../format';

type Possible = Exclude<Move, { to: null }>;

/** /boards/:id. Dragging a card changes the task, as far as its page would let one. */
export function BoardPage() {
  const id = useParams().id!;
  // Another board starts afresh: no filter, message or open dialog of the last one.
  return <BoardView key={id} id={id} />;
}

function BoardView({ id }: { id: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { q, setQ } = useAddressSearch();
  const [dialog, setDialog] = useState<'edit' | 'share' | null>(null);
  const [dragged, setDragged] = useState<Task | null>(null);
  const [over, setOver] = useState<number | null>(null);
  /** Tasks an executor was asked to pause or resume, with the status they had: it moves them when it answers. */
  const [asked, setAsked] = useState<Record<string, { status: Task['status']; what: string }>>({});

  const board = useQuery({ queryKey: ['board', id], queryFn: () => api.board(id) });
  const milestones = useQuery({ queryKey: ['milestones', null], queryFn: () => api.milestones() });
  const milestoneOf = useMemo(() => new Map(milestones.data?.map((m) => [m.id, m])), [milestones.data]);
  const cardsKey = ['cards', id, { q }];
  const cards = useQuery({
    queryKey: cardsKey,
    queryFn: () => api.boardCards(id, q),
    placeholderData: keepPreviousData,
    // Not under a card held in the air: it would drop it.
    refetchInterval: dragged ? false : 10_000,
  });

  const move = useMutation({
    mutationFn: ({ task, action }: { task: Task; action: Possible; column: number }) =>
      action.to === 'status' ? api.setStatus(task.key, action.status) : action.to === 'pause' ? api.pause(task.key) : api.activate(task.key),
    onMutate: async ({ task, action, column }) => {
      if (action.to !== 'status') return;
      await qc.cancelQueries({ queryKey: ['cards', id] });
      const before = qc.getQueryData<BoardCards>(cardsKey);
      if (before) qc.setQueryData(cardsKey, place(before, { ...task, status: action.status }, column));
      return { before, cardsKey };
    },
    onSuccess: (_t, { task, action }) => {
      if (action.to === 'status') return;
      const what = `Asked ${task.executorName ?? 'the executor'} to ${action.to}`;
      setAsked((cur) => ({ ...cur, [task.key]: { status: task.status, what } }));
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(ctx.cardsKey, ctx.before);
    },
    onSettled: (_r, _e, { task }) => {
      for (const queryKey of [['cards'], ['tasks'], ['milestones'], ['task', task.key], ['messages', task.key], ['inbox']]) void qc.invalidateQueries({ queryKey });
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteBoard(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['boards'] });
      navigate('/boards');
    },
  });

  // Not found, or not shared with this person: the same answer.
  if (board.error) return <div className="empty">{board.error.message}</div>;
  if (!board.data) return null;
  const b = board.data;
  const lanes = cards.data && lanesOf(cards.data);
  const send = (task: Task, column: number) => {
    const action = moveToLane(task, lanes![column]!);
    if (action.to) move.mutate({ task, action, column });
  };
  const newTask = !b.allProjects && b.projects[0] ? `/tasks/new?project=${encodeURIComponent(b.projects[0].slug)}` : '/tasks/new';

  return (
    <>
      <header className="topbar">
        <div style={{ minWidth: 0 }}>
          <div className="topbar__crumbs">
            <Link to="/boards">Boards</Link> /
          </div>
          <h1 className="topbar__title">{b.name}</h1>
        </div>
        <div className="topbar__actions">
          <button className="btn" onClick={() => setDialog('share')} title="Who sees this board">
            {b.visibility === 'private' ? <Lock size={13} /> : <Globe size={13} />} Share
          </button>
          {b.canEdit && (
            <>
              <button className="btn" onClick={() => setDialog('edit')}>
                <Pencil size={13} /> Edit
              </button>
              <button
                className="btn btn--icon btn--danger"
                aria-label="Delete board"
                title="Delete board"
                disabled={remove.isPending}
                onClick={() => confirm(`Delete the board ${b.name}? Its tasks stay.`) && remove.mutate()}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
          {q && <Link to={searchLink(q)}>Search everywhere</Link>}
          <SearchBox className="board__search" q={q} onSearch={setQ} label="Search in this board" placeholder="Search in this board" />
          <AssigneeFilter q={q} onChange={setQ} />
          <button className="btn btn--primary" onClick={() => navigate(newTask)}>
            <Plus size={14} /> New task
          </button>
        </div>
      </header>

      {(move.error ?? remove.error ?? cards.error) && (
        <div className="form-error board__error" role="alert">
          {(move.error ?? remove.error ?? cards.error)!.message}
        </div>
      )}

      <div className="board">
        {lanes?.map((c, i) => {
          const home = !!dragged && c.tasks.some((t) => t.id === dragged.id);
          const target = dragged && !home ? moveToLane(dragged, c) : null;
          return (
            <section
              key={i}
              className={`board__column ${c.backlog ? 'board__column--backlog' : ''} ${target?.to ? 'board__column--open' : ''} ${target?.to && over === i ? 'board__column--over' : ''}`}
              aria-label={c.name}
              onDragOver={(e) => {
                if (!target?.to) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (over !== i) setOver(i);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((cur) => (cur === i ? null : cur));
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged) send(dragged, i);
                setDragged(null);
                setOver(null);
              }}
            >
              <header className="board__head">
                {!c.backlog &&
                  c.statuses.map((s) => (
                    <span key={s} className="filter-chip__dot" title={s} style={{ background: STATUS_COLORS[s] }} />
                  ))}
                <span className="board__name">{c.name}</span>
                {c.backlog && b.backlog && (
                  <Link className="board__source" to={`/searches/${b.backlog.id}`} title={`From the saved search: ${b.backlog.query}`}>
                    <Bookmark size={11} /> {b.backlog.name}
                  </Link>
                )}
                <span className="board__count">{c.total}</span>
              </header>
              <div className="board__cards">
                {c.backlog?.error && (
                  <p className="board__more" role="alert">
                    Its search no longer works, so the drafts are in the columns. {c.backlog.error}
                  </p>
                )}
                {c.tasks.map((t) => (
                  <Card
                    key={t.id}
                    task={t}
                    lanes={lanes}
                    milestone={t.milestoneId ? milestoneOf.get(t.milestoneId) : undefined}
                    showStatus={c.statuses.length > 1}
                    asked={asked[t.key]?.status === t.status ? asked[t.key]!.what : undefined}
                    held={dragged?.id === t.id}
                    onHold={setDragged}
                    onSend={send}
                  />
                ))}
                {c.total > c.tasks.length && (
                  <p className="faint board__more">
                    {c.total - c.tasks.length} more: search or choose an assignee to find them.
                  </p>
                )}
              </div>
              {target && (
                <div className={`board__drop ${target.to ? '' : 'board__drop--no'}`}>
                  <span>{dropText(target, dragged!)}</span>
                </div>
              )}
            </section>
          );
        })}
      </div>
      {!!cards.data?.elsewhere && (
        <p className="faint board__elsewhere">
          {cards.data.elsewhere} {cards.data.elsewhere === 1 ? 'task is' : 'tasks are'} in a status this board has no column for.
        </p>
      )}

      {dialog === 'edit' && <BoardDialog board={b} onClose={() => setDialog(null)} />}
      {dialog === 'share' && <ShareDialog board={b} onClose={() => setDialog(null)} />}
    </>
  );
}

function dropText(move: Move, task: Task): string {
  if (move.to === null) return move.why;
  if (move.to === 'status') return `Becomes ${move.status}`;
  return `Ask ${task.executorName ?? 'the executor'} to ${move.to}`;
}

function Card(props: {
  task: Task;
  lanes: Lane[];
  milestone?: Milestone;
  showStatus: boolean;
  asked?: string;
  held: boolean;
  onHold: (task: Task | null) => void;
  onSend: (task: Task, column: number) => void;
}) {
  const { task: t, lanes } = props;
  const why = stuck(t, lanes);
  return (
    <article
      className={`task-card ${why ? 'task-card--stuck' : ''} ${props.held ? 'task-card--held' : ''}`}
      draggable={!why}
      title={why}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', t.key);
        // Later: a page that changes while the drag starts makes Chrome give it up.
        setTimeout(() => props.onHold(t));
      }}
      onDragEnd={() => setTimeout(() => props.onHold(null))}
    >
      <div className="task-card__top">
        <span className="task-key">{t.key}</span>
        {t.priority !== 'none' && <PriorityLabel priority={t.priority} iconOnly />}
        {props.showStatus && <StatusBadge status={t.status} />}
        {/* The same moves without a mouse. */}
        {!why && (
          <select
            className="task-card__move"
            aria-label={`Move ${t.key}`}
            title="Move to…"
            value=""
            onChange={(e) => e.target.value && props.onSend(t, Number(e.target.value))}
          >
            <option value="">Move…</option>
            {lanes.map((c, i) => {
              const m = moveToLane(t, c);
              return (
                <option key={i} value={i} disabled={!m.to}>
                  {c.name}
                  {m.to === 'pause' || m.to === 'resume' ? ` (${m.to})` : ''}
                </option>
              );
            })}
          </select>
        )}
      </div>
      <Link to={`/tasks/${t.key}`} className="task-card__title" draggable={false}>
        {t.title}
      </Link>
      {t.source && (
        <div className="task-card__source">
          <SourceTag type={t.source.type} name={t.source.name} />
          <SourceState source={t.source} />
        </div>
      )}
      {t.found && <MatchLine taskKey={t.key} match={t.found} />}
      {t.status === 'blocked' && t.blockedReason && <p className="task-card__reason">{t.blockedReason}</p>}
      {t.labels.length > 0 && (
        <div>
          {t.labels.map((l) => (
            <span key={l} className="label-chip">
              {l}
            </span>
          ))}
        </div>
      )}
      {props.milestone && <MilestoneChip milestone={props.milestone} />}
      {(t.checklist.length > 0 || t.executorId || t.assigneeUserName || t.assigneeAgentName) && (
        <div className="task-card__foot">
          {t.checklist.length > 0 && <Progress items={t.checklist} />}
          {t.executorId && (
            <span className="task-card__executor" title={why ?? `Its status comes from ${t.executorName}: you can pause${t.managesExecutor ? ' or resume' : ''} it`}>
              {why ? <Lock size={12} aria-label="Cannot be moved" /> : <Server size={12} />} {t.executorName}
            </span>
          )}
          <span className="task-card__who">
            {t.assigneeAgentName && <span className="faint">{t.assigneeAgentName}</span>}
            {t.assigneeUserName && (
              <span title={t.assigneeUserName}>
                <Avatar name={t.assigneeUserName} />
              </span>
            )}
          </span>
        </div>
      )}
      {props.asked && <p className="task-card__asked">{props.asked}</p>}
    </article>
  );
}

function ShareDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const { id } = board;
  return (
    <AccessDialog
      title={`Who sees ${board.name}`}
      onClose={onClose}
      queryKey={['board-access', id]}
      changes={[['board', id], ['boards']]}
      source={{
        load: () => api.boardAccess(id),
        setVisibility: (visibility) => api.setBoardVisibility(id, visibility),
        grant: (who) => api.shareBoard(id, who),
        revoke: (who) => api.unshareBoard(id, who),
      }}
      roles={{ viewer: 'Viewer', editor: 'Editor' }}
      given="viewer"
      texts={{
        private: 'The people and groups below see the board, and the administrators.',
        workspace: 'Everyone sees the board. The people and groups below keep it if it becomes private.',
        roles: 'Editors also change the board and who sees it. Sharing a board opens no private project: each person finds only the tasks they see anyway.',
        readOnly: 'An editor of the board or an administrator can change this.',
      }}
    />
  );
}

const WHOSE: Option[] = [
  { kind: 'choice', id: '', name: 'Anyone' },
  { kind: 'choice', id: 'me', name: 'Assigned to me' },
  { kind: 'choice', id: 'none', name: 'Unassigned' },
];

/** Writes the assignee filter of the search, and shows what is written there. */
function AssigneeFilter({ q, onChange }: { q: string; onChange: (q: string) => void }) {
  const written = filterValues(q, 'assignee');
  const only = written.length === 1 ? written[0]! : undefined;
  const chosen = written.length === 0 ? '' : ['me', 'none'].find((v) => v === only?.toLowerCase());
  return (
    <PersonMenu
      label="Assignee"
      pinned={WHOSE}
      queryKey={['board-assignee']}
      // The filter is a name: people who share it are one choice.
      find={async (text) => {
        const names = [...new Set((await api.findPeople({ q: text })).map((p) => p.name))];
        return names.map((name) => ({ kind: 'user' as const, id: name, name }));
      }}
      taken={(o) => ((o.kind === 'choice' ? o.id === chosen : !!only && fold(o.name) === fold(only)) ? 'shown' : null)}
      onPick={(o) => onChange(withFilter(q, 'assignee', o.kind === 'choice' ? (o.id ? [o.id] : []) : [filterName('assignee', o.name)]))}
    >
      <span className="person-menu__name">{WHOSE.find((w) => w.id === chosen)?.name ?? written.join(', ')}</span>
    </PersonMenu>
  );
}
