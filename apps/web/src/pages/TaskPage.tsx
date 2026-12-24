import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Archive, ArchiveRestore, ArrowDownNarrowWide, ArrowUpNarrowWide, Check, Circle, CircleCheck, CircleDot, CircleSlash, Info, Link2, Lock, Pause, Pencil, Play, Quote as QuoteIcon, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { api, type ChecklistItem, type Priority, type Quote, type Task, type TaskMessage, type TaskSource, type TaskStatus } from '../api';
import { Markdown, QuoteBlock, SourceState, SourceTag, StatusBadge } from '../components/bits';
import { Composer } from '../components/Composer';
import { MilestoneField } from '../components/Milestones';
import { AssigneeField } from '../components/PersonMenu';
import { TaskLinks } from '../components/TaskLinks';
import { TaskTextFields } from '../components/TaskTextFields';
import { lineDiff } from '../diff';
import { fullTime, PRIORITY_LABELS, PRIORITY_ORDER, relativeTime, STATUS_COLORS, STATUS_ORDER, TRACKERS } from '../format';

export function TaskPage() {
  const { key } = useParams() as { key: string };
  const qc = useQueryClient();
  // A task on an executor changes without us: refresh while it is mirrored.
  const task = useQuery({
    queryKey: ['task', key],
    queryFn: () => api.task(key),
    refetchInterval: (q) => refreshEvery(q.state.data),
  });
  const messages = useQuery({
    queryKey: ['messages', key],
    queryFn: () => api.messages(key),
    refetchInterval: refreshEvery(task.data),
  });
  const project = useQuery({
    queryKey: ['project', task.data?.projectSlug],
    queryFn: () => api.project(task.data!.projectSlug),
    enabled: !!task.data && !task.data.executorTaskId,
  });
  // Which of the project's executors a task not sent yet goes to; empty means the default.
  const [target, setTarget] = useState('');
  const agents = useQuery({ queryKey: ['agents'], queryFn: api.agents });
  const [editing, setEditing] = useState<false | 'title' | 'objective'>(false);
  const people = useQuery({ queryKey: ['people', { task: key }], queryFn: () => api.people({ task: key }) });
  const [order, setOrder] = useTimelineOrder();
  const [quote, setQuote] = useState<Quote | null>(null);
  // Quoting the same message twice still moves to the composer.
  const [quoted, setQuoted] = useState(0);
  const composer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (quoted) composer.current?.scrollIntoView({ block: 'nearest' });
  }, [quoted]);
  useEffect(() => setQuote(null), [key]);

  // What the inbox has about this task is read here, also what arrives while the page is open.
  const newest = messages.data?.at(-1)?.n;
  useEffect(() => {
    if (newest === undefined) return;
    api.readTask(key).then(
      () => qc.invalidateQueries({ queryKey: ['inbox'] }),
      () => {}, // Stays unread: nothing to tell.
    );
  }, [key, newest, qc]);

  // An address ending in #m-12 is message 12.
  const location = useLocation();
  const linked = /^#m-(\d+)$/.exec(location.hash)?.[1];
  const loaded = newest !== undefined;
  useEffect(() => {
    if (linked && loaded) document.getElementById(`m-${linked}`)?.scrollIntoView({ block: 'center' });
  }, [linked, loaded, location.key]);

  const update = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateTask>[1]) => api.updateTask(key, patch),
    onSuccess: (t) => {
      qc.setQueryData(['task', key], t);
      void qc.invalidateQueries({ queryKey: ['messages', key] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['milestones'] });
    },
  });

  const control = useMutation({
    mutationFn: (action: { activateOn: string | undefined } | 'pause' | { status: TaskStatus }) =>
      action === 'pause' ? api.pause(key) : 'status' in action ? api.setStatus(key, action.status) : api.activate(key, action.activateOn),
    onSuccess: (t) => {
      qc.setQueryData(['task', key], t);
      void qc.invalidateQueries({ queryKey: ['messages', key] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['milestones'] });
    },
  });

  const sendText = useMutation({
    mutationFn: () => api.sendText(key),
    onSuccess: (t) => {
      qc.setQueryData(['task', key], t);
      void qc.invalidateQueries({ queryKey: ['messages', key] });
    },
  });

  if (task.error) return <div className="empty">{task.error.message}</div>;
  if (!task.data) return null;
  const t = task.data;
  // Until the task is sent to an executor, its status is the people's to move.
  const manual = !t.executorId;
  // While its connector is there, title and text of an external task are changed in the other tracker.
  const external = !!t.source?.connectorId;
  // Finished here and open again there: it can start again.
  const openAgain = external && t.status === 'done' && !t.source!.closedAt && !t.source!.missingAt;
  const canActivate = t.executorTaskId ? CAN_ACTIVATE.includes(t.status) || openAgain : manual && t.status !== 'done';
  // A task not created on an executor yet can go to any of its project's executors that the person manages.
  const targets = !t.executorTaskId && canActivate ? (project.data?.executors ?? []) : [];
  const choices = targets.filter((l) => l.canManage);
  const preset = t.executorId ?? project.data?.defaultExecutorId;
  const chosen =
    choices.find((l) => l.executorId === target) ??
    choices.find((l) => l.executorId === preset) ??
    (choices.length === 1 ? choices[0] : undefined);
  // The executors are other people's: starting or resuming is up to them and the administrators.
  const notYours = t.executorTaskId ? !t.managesExecutor : targets.length > 0 && choices.length === 0;
  const theirs = t.executorTaskId ? (t.executorName ?? 'its executor') : targets.map((l) => l.name).join(', ');
  const comment = (
    <div ref={composer}>
      <Composer
        key={key}
        taskKey={key}
        quote={quote}
        onClearQuote={() => setQuote(null)}
        focusKey={quoted}
        onSent={() => setQuote(null)}
        hint={external ? `Goes to the team and the agent, not to ${TRACKERS[t.source!.type]}.` : undefined}
      />
    </div>
  );

  return (
    <>
      <header className="topbar">
        <div style={{ minWidth: 0 }}>
          <div className="topbar__crumbs">
            <Link to={`/projects/${t.projectSlug}`}>{t.projectName}</Link> / <span className="task-key">{t.key}</span>
          </div>
        </div>
        <div className="topbar__actions">
          <StatusBadge status={t.status} />
          <span className="faint" title={fullTime(t.updatedAt)}>
            Updated {relativeTime(t.updatedAt)}
          </span>
          {choices.length > 1 && (
            <select
              className="select select--inline"
              aria-label="Executor"
              title="The executor the task is sent to. It stays there."
              value={chosen?.executorId ?? ''}
              onChange={(e) => setTarget(e.target.value)}
            >
              {!chosen && <option value="">Choose an executor…</option>}
              {choices.map((l) => (
                <option key={l.executorId} value={l.executorId}>
                  {l.name} / {l.executorProjectId}
                  {l.executorId === project.data?.defaultExecutorId ? ' (default)' : ''}
                </option>
              ))}
            </select>
          )}
          {canActivate && (
            <button
              className="btn btn--primary"
              onClick={() => control.mutate({ activateOn: chosen?.executorId })}
              disabled={control.isPending || notYours || (choices.length > 1 && !chosen)}
              title={
                notYours
                  ? `Only who connected ${theirs}, or an administrator, can ${t.executorTaskId ? 'resume' : 'start'} it`
                  : t.executorTaskId
                    ? `Resume the task on ${t.executorName ?? 'its executor'}`
                    : chosen
                      ? `Send the task to ${chosen.name}`
                      : 'Send the task to the chosen executor'
              }
            >
              <Play size={13} /> {t.executorTaskId ? 'Resume' : 'Activate'}
            </button>
          )}
          {CAN_PAUSE.includes(t.status) && t.executorTaskId && (
            <button className="btn" onClick={() => control.mutate('pause')} disabled={control.isPending}>
              <Pause size={13} /> Pause
            </button>
          )}
          {!external && (
            <button className="btn" onClick={() => setEditing('title')} disabled={!!editing}>
              <Pencil size={13} /> Edit
            </button>
          )}
          <button className="btn" onClick={() => update.mutate({ archived: !t.archived })}>
            {t.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />} {t.archived ? 'Unarchive' : 'Archive'}
          </button>
        </div>
      </header>
      <div className="content">
        <div className="task-detail">
          <div className="task-detail__main">
            {editing ? (
              <EditForm
                task={t}
                focus={editing}
                busy={update.isPending}
                error={update.error?.message}
                onCancel={() => setEditing(false)}
                onSave={(patch) => update.mutate(patch, { onSuccess: () => setEditing(false) })}
              />
            ) : (
              <>
                {control.error && <div className="form-error">{control.error.message}</div>}
                {t.source && (
                  <div className="task-source">
                    <SourceTag type={t.source.type} name={t.source.name} />
                    <SourceState source={t.source} link />
                  </div>
                )}
                <h1
                  className={external ? 'task-detail__title' : 'task-detail__title task-detail__editable'}
                  title={external ? undefined : 'Double-click to edit'}
                  onDoubleClick={() => !external && setEditing('title')}
                >
                  {t.title}
                </h1>
                {t.status === 'blocked' && t.blockedReason && (
                  <div className="notice-banner">
                    <strong>Blocked.</strong> {t.blockedReason}
                  </div>
                )}
                {t.source?.outdated && (
                  <ChangedText
                    task={t}
                    source={t.source}
                    outdated={t.source.outdated}
                    busy={sendText.isPending}
                    error={sendText.error?.message}
                    onSend={() => sendText.mutate()}
                  />
                )}
                <section className="task-detail__section">
                  <span className="section-label">
                    Objective
                    {external && (
                      <span className="section-label__from">
                        <Lock size={11} /> from {TRACKERS[t.source!.type]}
                      </span>
                    )}
                  </span>
                  <div
                    className={external ? undefined : 'task-detail__editable'}
                    title={external ? undefined : 'Double-click to edit'}
                    onDoubleClick={(e) => {
                      if (!external && !(e.target as HTMLElement).closest('a')) setEditing('objective');
                    }}
                  >
                    {t.objective ? (
                      <Markdown source={t.objective} />
                    ) : (
                      <span className="faint">
                        {external ? `No description in ${TRACKERS[t.source!.type]}.` : 'No objective yet. Double-click to write one.'}
                      </span>
                    )}
                  </div>
                </section>
              </>
            )}
            {t.source && (
              <section className="task-detail__section">
                <label className="section-label" htmlFor="agent-notes">
                  Notes for the agent
                </label>
                <AgentNotes
                  key={key}
                  notes={t.agentNotes}
                  error={update.error?.message}
                  onSave={(agentNotes) => update.mutateAsync({ agentNotes })}
                />
              </section>
            )}
            <section className="task-detail__section">
              <span className="section-label">Checklist</span>
              <Checklist taskKey={key} items={t.checklist} editable={manual} />
            </section>
            <section className="task-detail__section">
              <span className="section-label">Linked tasks</span>
              <TaskLinks key={key} taskKey={key} />
            </section>
            <section className="task-detail__section">
              <div className="section-head">
                <span className="section-label">Activity</span>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setOrder(order === 'asc' ? 'desc' : 'asc')}
                  title={order === 'asc' ? 'Show the newest first' : 'Show the oldest first'}
                >
                  {order === 'asc' ? <ArrowUpNarrowWide size={13} /> : <ArrowDownNarrowWide size={13} />}
                  {order === 'asc' ? 'Oldest first' : 'Newest first'}
                </button>
              </div>
              {/* The composer sits at the newest end of the timeline. */}
              {order === 'desc' && comment}
              <Timeline
                messages={messages.data ?? []}
                source={t.source}
                order={order}
                target={linked ? Number(linked) : undefined}
                onQuote={(m) => {
                  setQuote({ n: m.n, author: author(m), excerpt: m.content.replace(/\s+/g, ' ').trim().slice(0, 280) });
                  setQuoted((n) => n + 1);
                }}
              />
              {order === 'asc' && comment}
            </section>
          </div>

          <aside className="task-detail__side">
            <div className="props">
              <span className="props__key">Status</span>
              <span className="props__value">
                {manual ? (
                  <select
                    className="select select--inline status-select"
                    style={{ borderLeftColor: STATUS_COLORS[t.status] }}
                    value={t.status}
                    disabled={control.isPending}
                    title="No executor works on this task: set its status by hand"
                    onChange={(e) => control.mutate({ status: e.target.value as TaskStatus })}
                  >
                    {STATUS_ORDER.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                ) : (
                  <StatusBadge status={t.status} />
                )}
              </span>

              <span className="props__key">Assignee</span>
              <span className="props__value">
                <AssigneeField
                  where={{ task: key }}
                  value={t.assigneeUserId ? { id: t.assigneeUserId, name: t.assigneeUserName ?? '' } : null}
                  // Assigned before losing the project, or deactivated since.
                  note={people.data && !people.data.some((p) => p.id === t.assigneeUserId) ? '(no access)' : undefined}
                  onChange={(p) => update.mutate({ assigneeUserId: p?.id ?? null })}
                />
              </span>

              <span className="props__key">Agent</span>
              <span className="props__value">
                <select
                  className="select select--inline"
                  aria-label="Agent"
                  value={t.assigneeAgentId ?? ''}
                  onChange={(e) => update.mutate({ assigneeAgentId: e.target.value || null })}
                >
                  <option value="">No agent</option>
                  {agents.data?.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </span>

              <span className="props__key">Priority</span>
              <span className="props__value">
                <select
                  className="select select--inline"
                  value={t.priority}
                  onChange={(e) => update.mutate({ priority: e.target.value as Priority })}
                >
                  {PRIORITY_ORDER.map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </select>
              </span>

              <span className="props__key">Milestone</span>
              <span className="props__value">
                <MilestoneField
                  projectSlug={t.projectSlug}
                  value={t.milestoneId}
                  onChange={(milestoneId) => update.mutate({ milestoneId })}
                />
              </span>

              <span className="props__key">Labels</span>
              <span className="props__value">
                <LabelsField labels={t.labels} onSave={(labels) => update.mutate({ labels })} />
              </span>

              <span className="props__key">Project</span>
              <span className="props__value">
                <Link to={`/projects/${t.projectSlug}`}>{t.projectName}</Link>
              </span>

              <span className="props__key">Executor</span>
              <span className="props__value">
                {t.executorId ? (
                  <>
                    {t.executorName ?? 'Executor'}
                    {t.executorTaskId && <span className="mono faint"> · {t.executorTaskId}</span>}
                  </>
                ) : (
                  <span className="faint">Not started</span>
                )}
                {canActivate && notYours && (
                  <div className="field__hint">
                    {t.executorTaskId ? 'Resuming it' : `Starting it on ${theirs}`} is up to who connected the executor, or an
                    administrator.
                  </div>
                )}
              </span>

              {t.branch && (
                <>
                  <span className="props__key">Branch</span>
                  <span className="props__value mono">{t.branch}</span>
                </>
              )}
              {t.pullRequestUrl && (
                <>
                  <span className="props__key">Pull request</span>
                  <span className="props__value">
                    <a href={t.pullRequestUrl} target="_blank" rel="noreferrer">
                      {t.pullRequestUrl.replace(/^https?:\/\/(www\.)?/, '')}
                    </a>
                  </span>
                </>
              )}

              {t.reporterName && (
                <>
                  <span className="props__key">Reporter</span>
                  <span className="props__value">{t.reporterName}</span>
                </>
              )}

              <span className="props__key">Created</span>
              <span className="props__value muted">{fullTime(t.createdAt)}</span>

              <span className="props__key">Updated</span>
              <span className="props__value muted">
                {fullTime(t.updatedAt)}
                {t.updatedBy && ` by ${t.updatedBy}`}
              </span>
            </div>
            {t.source && (
              <div className="task-detail__external">
                <span className="section-label">In {TRACKERS[t.source.type]}</span>
                <div className="props">
                  <span className="props__key">State</span>
                  <span className="props__value">{t.source.missingAt ? 'Not found' : t.source.state}</span>
                  {t.source.reporter && (
                    <>
                      <span className="props__key">Reporter</span>
                      <span className="props__value">{t.source.reporter}</span>
                    </>
                  )}
                  <span className="props__key">Synced</span>
                  <span className="props__value" title={fullTime(t.source.checkedAt)}>
                    {relativeTime(t.source.checkedAt)}
                  </span>
                </div>
                <p className="faint">
                  {external
                    ? `For information. The status above is ours: it changes from there only when the issue is closed, and becomes done.`
                    : 'The connector was removed: this is how the issue was then, and nothing updates it.'}
                </p>
              </div>
            )}
            <p className="faint" style={{ fontSize: 12, marginTop: 24, display: 'flex', gap: 6 }}>
              <Info size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              The assignee follows the task and gets its updates in the inbox, as the reporter does. The agent does the
              work on the executor.
            </p>
            <p className="faint" style={{ fontSize: 12, display: 'flex', gap: 6 }}>
              <Info size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              {manual
                ? 'Set the status and the checklist by hand while no executor works on the task. Once it is activated, the checklist goes with it, and status, checklist and branch come from the executor.'
                : 'Status, checklist and branch come from the executor working on the task.'}
            </p>
          </aside>
        </div>
      </div>
    </>
  );
}

function EditForm(props: {
  task: Task;
  focus: 'title' | 'objective';
  busy: boolean;
  error?: string;
  onCancel: () => void;
  onSave: (patch: { title: string; objective: string }) => void;
}) {
  const [title, setTitle] = useState(props.task.title);
  const [objective, setObjective] = useState(props.task.objective);
  const save = () => {
    if (!title.trim()) return;
    // Send only what changed: each change is a timeline entry and an edit forwarded to the executor.
    const patch: { title?: string; objective?: string } = {};
    if (title !== props.task.title) patch.title = title;
    if (objective !== props.task.objective) patch.objective = objective;
    if (Object.keys(patch).length === 0) props.onCancel();
    else props.onSave(patch as { title: string; objective: string });
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {props.error && <div className="form-error">{props.error}</div>}
      <TaskTextFields
        title={title}
        objective={objective}
        onTitle={setTitle}
        onObjective={setObjective}
        onSubmit={save}
        onCancel={props.onCancel}
        autoFocus={props.focus}
      />
      <div className="composer__actions" style={{ marginTop: -16, marginBottom: 28 }}>
        <span className="faint" style={{ marginRight: 'auto', fontSize: 11 }}>
          Ctrl+Enter to save · Esc to cancel
        </span>
        <button type="button" className="btn" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn--primary" disabled={props.busy || !title.trim()}>
          Save
        </button>
      </div>
    </form>
  );
}

function LabelsField({ labels, onSave }: { labels: string[]; onSave: (labels: string[]) => void }) {
  const [text, setText] = useState<string | null>(null);
  if (text === null) {
    return (
      <span onClick={() => setText(labels.join(', '))} style={{ cursor: 'pointer' }} title="Click to edit">
        {labels.length ? labels.map((l) => <span key={l} className="label-chip">{l}</span>) : <span className="faint">None</span>}
      </span>
    );
  }
  const save = () => {
    onSave(text.split(',').map((s) => s.trim()).filter(Boolean));
    setText(null);
  };
  return (
    <input
      className="input"
      autoFocus
      value={text}
      placeholder="comma, separated"
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') save();
        if (e.key === 'Escape') setText(null);
      }}
    />
  );
}

const CHECK_ICONS = {
  pending: Circle,
  in_progress: CircleDot,
  done: CircleCheck,
  skipped: CircleSlash,
} as const;

/** Clicking an item's icon moves it along: pending, in progress, done, pending again. */
const NEXT_CHECK: Record<ChecklistItem['status'], ChecklistItem['status']> = {
  pending: 'in_progress',
  in_progress: 'done',
  done: 'pending',
  skipped: 'pending',
};

function Checklist({ taskKey, items, editable }: { taskKey: string; items: ChecklistItem[]; editable: boolean }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState('');
  const [rewording, setRewording] = useState<{ id: string; text: string } | null>(null);
  const save = useMutation({
    mutationFn: (next: { id?: string; text: string; status?: ChecklistItem['status'] }[]) =>
      api.setChecklist(taskKey, next),
    onSuccess: (t) => {
      qc.setQueryData(['task', taskKey], t);
      void qc.invalidateQueries({ queryKey: ['messages', taskKey] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
  const write = (next: ChecklistItem[]) => save.mutate(next.map(({ id, text, status }) => ({ id, text, status })));
  const add = () => {
    const text = draft.trim();
    if (!text) return;
    save.mutate([...items, { text }], { onSuccess: () => setDraft('') });
  };
  const reword = () => {
    if (!rewording) return;
    const text = rewording.text.trim();
    setRewording(null);
    if (text) write(items.map((i) => (i.id === rewording.id ? { ...i, text } : i)));
  };

  if (!editable && items.length === 0) {
    return <div className="faint">No checklist items. The planner writes them.</div>;
  }
  return (
    <>
      {items.length > 0 && (
        <ul className={editable ? 'checklist checklist--editable' : 'checklist'}>
          {items.map((i) => {
            const Icon = CHECK_ICONS[i.status];
            const icon = <Icon size={15} className={`checklist__icon checklist__icon--${i.status}`} />;
            if (!editable) {
              return (
                <li key={i.id}>
                  {icon}
                  <span className={`checklist__text--${i.status}`}>{i.text}</span>
                </li>
              );
            }
            return (
              <li key={i.id}>
                <button
                  type="button"
                  className="checklist__toggle"
                  title={`Mark ${NEXT_CHECK[i.status].replace('_', ' ')}`}
                  disabled={save.isPending}
                  onClick={() => write(items.map((x) => (x.id === i.id ? { ...x, status: NEXT_CHECK[i.status] } : x)))}
                >
                  {icon}
                </button>
                {rewording?.id === i.id ? (
                  <input
                    className="input checklist__input"
                    autoFocus
                    value={rewording.text}
                    onChange={(e) => setRewording({ id: i.id, text: e.target.value })}
                    onBlur={reword}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') reword();
                      if (e.key === 'Escape') setRewording(null);
                    }}
                  />
                ) : (
                  <span
                    className={`checklist__text checklist__text--${i.status}`}
                    title="Double-click to reword"
                    onDoubleClick={() => setRewording({ id: i.id, text: i.text })}
                  >
                    {i.text}
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn--ghost btn--icon checklist__remove"
                  aria-label={`Remove ${i.text}`}
                  disabled={save.isPending}
                  onClick={() => write(items.filter((x) => x.id !== i.id))}
                >
                  <X size={13} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {editable && (
        <form
          className="checklist__add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            className="input"
            placeholder="Add a checklist item"
            value={draft}
            maxLength={1000}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" className="btn" disabled={!draft.trim() || save.isPending}>
            Add
          </button>
        </form>
      )}
      {save.error && <div className="form-error">{save.error.message}</div>}
    </>
  );
}

/** Every 5 seconds while an executor works, now and then for what a connector may change. */
function refreshEvery(t: Task | undefined): number | false {
  if (t?.executorTaskId && t.status !== 'done') return 5000;
  return t?.source?.connectorId ? 30_000 : false;
}

/** The text changed in the other tracker after the task was sent: a person decides whether the agent gets it. */
function ChangedText(props: {
  task: Task;
  source: TaskSource;
  outdated: { title: string; objective: string };
  busy: boolean;
  error?: string;
  onSend: () => void;
}) {
  const { task: t, outdated } = props;
  const [open, setOpen] = useState(false);
  const executor = t.executorName ?? 'The executor';
  const text = (v: { title: string; objective: string }) => `${v.title}\n\n${v.objective}`;
  return (
    <div className="notice-banner changed-text">
      <AlertTriangle size={16} className="changed-text__icon" />
      <div className="changed-text__says">
        <strong>The text changed in {TRACKERS[props.source.type]}.</strong> {executor} has the earlier version.
        {props.error && <div className="form-error">{props.error}</div>}
      </div>
      <button type="button" className="btn btn--ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide the change' : 'See the change'}
      </button>
      <button type="button" className="btn btn--primary" disabled={props.busy} onClick={props.onSend}>
        Send the new text
      </button>
      {open && (
        <div className="diff">
          {lineDiff(text(outdated), text(t)).map((l, i) => (
            <div key={i} className={`diff__line diff__line--${l.kind}`}>
              <span aria-label={l.kind === 'same' ? undefined : l.kind}>{l.kind === 'added' ? '+' : l.kind === 'removed' ? '−' : ''}</span>
              {l.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AgentNotes({ notes, error, onSave }: { notes: string; error?: string; onSave: (notes: string) => Promise<unknown> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const changed = draft !== null && draft !== notes;
  const save = () => {
    if (!changed) return setDraft(null);
    // If it fails the text stays, with the error.
    onSave(draft).then(
      () => setDraft(null),
      () => {},
    );
  };
  return (
    <>
      <textarea
        id="agent-notes"
        className="textarea agent-notes"
        rows={2}
        value={draft ?? notes}
        placeholder="What the agent should know that the issue does not say"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
          if (e.key === 'Escape') setDraft(null);
        }}
      />
      <div className="agent-notes__foot">
        <span className="field__hint">Only here. The agent gets them after the objective.</span>
        {changed && (
          <>
            <button type="button" className="btn btn--sm" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn--primary btn--sm" onClick={save}>
              Save
            </button>
          </>
        )}
      </div>
      {changed && error && <div className="form-error">{error}</div>}
    </>
  );
}

const CAN_ACTIVATE: Task['status'][] = ['draft', 'paused', 'blocked'];
const CAN_PAUSE: Task['status'][] = ['planning', 'active', 'reviewing'];

function author(m: TaskMessage): string {
  return m.authorLabel ?? (m.authorKind === 'system' ? 'System' : m.authorKind);
}

/** A cycle message reads as "planner · plan" rather than "cycle". */
function cycleLabel(m: TaskMessage): string | null {
  const meta = (m.meta ?? {}) as { cycleRole?: string; cycleOutcome?: string };
  if (m.type !== 'cycle' || !meta.cycleRole) return null;
  return meta.cycleOutcome ? `${meta.cycleRole} cycle: ${meta.cycleOutcome}` : `${meta.cycleRole} cycle`;
}

/**
 * An executor can repeat the same system note every heartbeat (an agent
 * missing, say): consecutive identical notes show once, with a count and the
 * time of the latest.
 */
function collapseRepeats(messages: TaskMessage[]): { m: TaskMessage; count: number }[] {
  const out: { m: TaskMessage; count: number }[] = [];
  for (const m of messages) {
    const last = out.at(-1);
    if (last && m.type === 'system' && last.m.type === 'system' && last.m.content === m.content) {
      out[out.length - 1] = { m, count: last.count + 1 };
    } else out.push({ m, count: 1 });
  }
  return out;
}

type TimelineOrder = 'asc' | 'desc';
const ORDER_KEY = 'caretaker.timelineOrder';

/** The timeline's order, oldest or newest first, remembered in this browser for every task. */
function useTimelineOrder(): [TimelineOrder, (o: TimelineOrder) => void] {
  const [order, setOrder] = useState<TimelineOrder>(() => {
    try {
      return localStorage.getItem(ORDER_KEY) === 'desc' ? 'desc' : 'asc';
    } catch {
      return 'asc';
    }
  });
  const set = (o: TimelineOrder) => {
    setOrder(o);
    try {
      localStorage.setItem(ORDER_KEY, o);
    } catch {
      // Storage refused (private mode): the choice lasts until the page is left.
    }
  };
  return [order, set];
}

function Timeline({
  messages,
  source,
  order,
  target,
  onQuote,
}: {
  messages: TaskMessage[];
  /** Marks the comments written in the other tracker. */
  source: TaskSource | null;
  order: TimelineOrder;
  /** The message the page's address points at. */
  target?: number;
  onQuote: (m: TaskMessage) => void;
}) {
  if (messages.length === 0) return <div className="faint">No activity yet.</div>;
  // Repeats are collapsed in time order, so the latest of a run stays the one shown.
  const entries = collapseRepeats(messages);
  if (order === 'desc') entries.reverse();
  return (
    <div className="timeline">
      {entries.map(({ m, count }) =>
        m.type === 'system' ? (
          <div key={m.id} id={`m-${m.n}`} className="timeline__system" title={fullTime(m.createdAt)}>
            <Info size={13} className="timeline__system-icon" />
            <span>{m.content}</span>
            {count > 1 && <span className="label-chip">×{count}</span>}
            <span className="faint">· {relativeTime(m.createdAt)}</span>
          </div>
        ) : m.type === 'cycle' && !m.content.trim() ? (
          // A cycle carries no text of its own: who ran which role, and how it ended.
          <div key={m.id} className="timeline__system" title={fullTime(m.createdAt)}>
            <Info size={13} className="timeline__system-icon" />
            <span>
              {author(m)} · {cycleLabel(m) ?? 'cycle'}
            </span>
            <span className="faint">· {relativeTime(m.createdAt)}</span>
          </div>
        ) : (
          <article key={m.id} id={`m-${m.n}`} className={m.n === target ? 'msg msg--target' : 'msg'}>
            <div className="msg__head">
              <span className="msg__author">{author(m)}</span>
              {m.authorKind === 'external' && source && <SourceTag type={source.type} name={source.name} />}
              {m.type !== 'chat' && <span className={`msg__type msg__type--${m.type}`}>{cycleLabel(m) ?? m.type}</span>}
              <span className="msg__actions">
                {m.content.trim() && !m.meta.removed && (
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => onQuote(m)}>
                    <QuoteIcon size={12} /> Quote
                  </button>
                )}
                <MessageLink n={m.n} />
              </span>
              <span className="msg__time" title={fullTime(m.createdAt)}>
                {relativeTime(m.createdAt)}
              </span>
            </div>
            <div className="msg__body">
              {m.quote && (
                <Link to={`#m-${m.quote.n}`} replace className="quote-link">
                  <QuoteBlock quote={m.quote} />
                </Link>
              )}
              <Markdown source={m.content} mentions={m.meta.mentions} />
            </div>
          </article>
        ),
      )}
    </div>
  );
}

/** The address of a message: following it marks the message, and copies the address where the browser allows. */
function MessageLink({ n }: { n: number }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => {
    // No clipboard on plain http: the address is then in the address bar.
    navigator.clipboard?.writeText(`${window.location.origin}${window.location.pathname}#m-${n}`).then(
      () => setCopied(true),
      () => {},
    );
  };
  return (
    <Link
      to={`#m-${n}`}
      replace
      className="btn btn--ghost btn--icon"
      title={copied ? 'Copied' : 'Copy the link to this message'}
      aria-label="Copy the link to this message"
      onClick={copy}
    >
      {copied ? <Check size={13} /> : <Link2 size={13} />}
    </Link>
  );
}
