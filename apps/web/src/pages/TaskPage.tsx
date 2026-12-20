import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Circle, CircleCheck, CircleDot, CircleSlash, Info, Pause, Pencil, Play } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, type ChecklistItem, type Priority, type Task, type TaskMessage } from '../api';
import { Markdown, PriorityLabel, StatusBadge } from '../components/bits';
import { fullTime, PRIORITY_LABELS, PRIORITY_ORDER, relativeTime } from '../format';

export function TaskPage() {
  const { key } = useParams() as { key: string };
  const qc = useQueryClient();
  // A task on an executor changes without us: refresh while it is mirrored.
  const task = useQuery({
    queryKey: ['task', key],
    queryFn: () => api.task(key),
    refetchInterval: (q) => (q.state.data?.executorTaskId && q.state.data.status !== 'done' ? 5000 : false),
  });
  const live = !!task.data?.executorTaskId && task.data.status !== 'done';
  const messages = useQuery({
    queryKey: ['messages', key],
    queryFn: () => api.messages(key),
    refetchInterval: live ? 5000 : false,
  });
  const executors = useQuery({ queryKey: ['executors'], queryFn: api.executors });
  const agents = useQuery({ queryKey: ['agents'], queryFn: api.agents });
  const [editing, setEditing] = useState(false);

  const update = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateTask>[1]) => api.updateTask(key, patch),
    onSuccess: (t) => {
      qc.setQueryData(['task', key], t);
      void qc.invalidateQueries({ queryKey: ['messages', key] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  const control = useMutation({
    mutationFn: (action: 'activate' | 'pause') => (action === 'activate' ? api.activate(key) : api.pause(key)),
    onSuccess: (t) => {
      qc.setQueryData(['task', key], t);
      void qc.invalidateQueries({ queryKey: ['messages', key] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  if (task.error) return <div className="empty">{task.error.message}</div>;
  if (!task.data) return null;
  const t = task.data;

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
          {CAN_ACTIVATE.includes(t.status) && (
            <button
              className="btn btn--primary"
              onClick={() => control.mutate('activate')}
              disabled={control.isPending}
              title="Start the task on the project's executor"
            >
              <Play size={13} /> {t.executorTaskId ? 'Resume' : 'Activate'}
            </button>
          )}
          {CAN_PAUSE.includes(t.status) && t.executorTaskId && (
            <button className="btn" onClick={() => control.mutate('pause')} disabled={control.isPending}>
              <Pause size={13} /> Pause
            </button>
          )}
          <button className="btn" onClick={() => setEditing(true)} disabled={editing}>
            <Pencil size={13} /> Edit
          </button>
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
                busy={update.isPending}
                error={update.error?.message}
                onCancel={() => setEditing(false)}
                onSave={(patch) => update.mutate(patch, { onSuccess: () => setEditing(false) })}
              />
            ) : (
              <>
                {control.error && <div className="form-error">{control.error.message}</div>}
                <h1 className="task-detail__title">{t.title}</h1>
                {t.status === 'blocked' && t.blockedReason && (
                  <div className="notice-banner">
                    <strong>Blocked.</strong> {t.blockedReason}
                  </div>
                )}
                <section className="task-detail__section">
                  <span className="section-label">Objective</span>
                  {t.objective ? <Markdown source={t.objective} /> : <span className="faint">No objective yet.</span>}
                </section>
              </>
            )}
            <section className="task-detail__section">
              <span className="section-label">Checklist</span>
              <Checklist items={t.checklist} />
            </section>
            <section className="task-detail__section">
              <span className="section-label">Activity</span>
              <Timeline messages={messages.data ?? []} />
              <Composer taskKey={key} />
            </section>
          </div>

          <aside className="task-detail__side">
            <div className="props">
              <span className="props__key">Status</span>
              <span className="props__value">
                <StatusBadge status={t.status} />
              </span>

              <span className="props__key">Assignee</span>
              <span className="props__value">
                <select
                  className="select select--inline"
                  value={t.assigneeAgentId ?? ''}
                  onChange={(e) => update.mutate({ assigneeAgentId: e.target.value || null })}
                >
                  <option value="">Unassigned</option>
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
                    {executors.data?.find((e) => e.id === t.executorId)?.name ?? 'Executor'}
                    {t.executorTaskId && <span className="mono faint"> · {t.executorTaskId}</span>}
                  </>
                ) : (
                  <span className="faint">Not started</span>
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

              <span className="props__key">Created</span>
              <span className="props__value muted">{fullTime(t.createdAt)}</span>
            </div>
            <p className="faint" style={{ fontSize: 12, marginTop: 24, display: 'flex', gap: 6 }}>
              <Info size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              Status, checklist and branch come from the executor working on the task.
            </p>
          </aside>
        </div>
      </div>
    </>
  );
}

function EditForm(props: {
  task: Task;
  busy: boolean;
  error?: string;
  onCancel: () => void;
  onSave: (patch: { title: string; objective: string }) => void;
}) {
  const [title, setTitle] = useState(props.task.title);
  const [objective, setObjective] = useState(props.task.objective);
  return (
    <form
      className="task-detail__section"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSave({ title, objective });
      }}
    >
      {props.error && <div className="form-error">{props.error}</div>}
      <label className="field">
        <span className="field__label">Title</span>
        <input className="input" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span className="field__label">Objective</span>
        <textarea
          className="textarea"
          style={{ minHeight: 180 }}
          value={objective}
          onChange={(e) => setObjective(e.target.value)}
        />
      </label>
      <div className="composer__actions">
        <button type="button" className="btn" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn--primary" disabled={props.busy}>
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

function Checklist({ items }: { items: ChecklistItem[] }) {
  if (items.length === 0) return <div className="faint">No checklist items. The planner writes them.</div>;
  return (
    <ul className="checklist">
      {items.map((i) => {
        const Icon = CHECK_ICONS[i.status];
        return (
          <li key={i.id}>
            <Icon size={15} className={`checklist__icon checklist__icon--${i.status}`} />
            <span className={`checklist__text--${i.status}`}>{i.text}</span>
          </li>
        );
      })}
    </ul>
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
  return meta.cycleOutcome ? `${meta.cycleRole} · ${meta.cycleOutcome}` : meta.cycleRole;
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

function Timeline({ messages }: { messages: TaskMessage[] }) {
  if (messages.length === 0) return <div className="faint">No activity yet.</div>;
  return (
    <div className="timeline">
      {collapseRepeats(messages).map(({ m, count }) =>
        m.type === 'system' ? (
          <div key={m.id} className="timeline__system" title={fullTime(m.createdAt)}>
            <Info size={13} className="timeline__system-icon" />
            <span>{m.content}</span>
            {count > 1 && <span className="label-chip">×{count}</span>}
            <span className="faint">· {relativeTime(m.createdAt)}</span>
          </div>
        ) : (
          <article key={m.id} className="msg">
            <div className="msg__head">
              <span className="msg__author">{author(m)}</span>
              {m.type !== 'chat' && <span className={`msg__type msg__type--${m.type}`}>{cycleLabel(m) ?? m.type}</span>}
              <span className="msg__time" title={fullTime(m.createdAt)}>
                {relativeTime(m.createdAt)}
              </span>
            </div>
            <div className="msg__body">
              <Markdown source={m.content} />
            </div>
          </article>
        ),
      )}
    </div>
  );
}

function Composer({ taskKey }: { taskKey: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const send = useMutation({
    mutationFn: () => api.comment(taskKey, text),
    onSuccess: () => {
      setText('');
      void qc.invalidateQueries({ queryKey: ['messages', taskKey] });
    },
  });
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) send.mutate();
      }}
    >
      {send.error && <div className="form-error">{send.error.message}</div>}
      <textarea
        className="textarea"
        placeholder="Add a comment. Agents read the owner's comments as instructions."
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) send.mutate();
        }}
      />
      <div className="composer__actions">
        <span className="faint" style={{ marginRight: 'auto', fontSize: 11 }}>
          Markdown supported · Ctrl+Enter to send
        </span>
        <button type="submit" className="btn btn--primary" disabled={send.isPending || !text.trim()}>
          Comment
        </button>
      </div>
    </form>
  );
}
