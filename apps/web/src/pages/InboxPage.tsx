import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Play, Reply, RotateCcw, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, type BlockedTask, type InboxItem } from '../api';
import { Avatar, MentionText, QuoteBlock, StatusBadge } from '../components/bits';
import { Composer } from '../components/Composer';
import { fullTime, relativeTime } from '../format';

/**
 * What waits for the person signed in: the blocked tasks they follow, until
 * someone unblocks them, and what happened on tasks since they last looked.
 */
export function InboxPage() {
  const qc = useQueryClient();
  const [all, setAll] = useState(false);
  // The one reply being written: a blocked task's key or an item's id.
  const [replying, setReplying] = useState<string | null>(null);
  const inbox = useQuery({
    queryKey: ['inbox', 'list', all],
    queryFn: () => api.inbox(all),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['inbox'] });
  const mark = useMutation({
    mutationFn: (i: { id: string; read: boolean }) => api.setInboxRead(i.id, i.read),
    onSuccess: refresh,
  });
  const readAll = useMutation({ mutationFn: api.readAllInbox, onSuccess: refresh });
  const replyTo = (id: string) => ({
    open: replying === id,
    toggle: () => setReplying(replying === id ? null : id),
    close: () => setReplying(null),
  });

  const blocked = inbox.data?.blocked ?? [];
  const items = inbox.data?.items ?? [];
  const byTask = new Map<string, InboxItem[]>();
  for (const i of items) byTask.set(i.task.key, [...(byTask.get(i.task.key) ?? []), i]);
  const error = mark.error ?? readAll.error;

  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Inbox</h1>
        <div role="group" aria-label="Show" className="inbox__filter">
          {[false, true].map((v) => (
            <button
              key={String(v)}
              type="button"
              className={`filter-chip ${all === v ? 'filter-chip--on' : ''}`}
              aria-pressed={all === v}
              onClick={() => setAll(v)}
            >
              {v ? 'All' : 'Unread'}
            </button>
          ))}
        </div>
        <div className="topbar__actions">
          <button
            type="button"
            className="btn"
            onClick={() => readAll.mutate()}
            disabled={readAll.isPending || !items.some((i) => !i.read)}
          >
            <Check size={14} /> Mark all as read
          </button>
        </div>
      </header>
      <div className="content">
        <div className="inbox">
          {error && <div className="form-error">{error.message}</div>}
          {blocked.length > 0 && (
            <Section title="Needs you" hint="Stays here until the task is unblocked">
              {blocked.map((t) => (
                <Blocked key={`${t.key} ${t.since}`} task={t} reply={replyTo(t.key)} />
              ))}
            </Section>
          )}
          {byTask.size > 0 && (
            <Section title="Updates" hint="Opening a task marks its updates as read">
              {[...byTask].map(([key, group]) => (
                <article key={key} className="inbox__card">
                  <TaskHead task={group[0].task} />
                  {group.map((i) => (
                    <Item
                      key={i.id}
                      item={i}
                      reply={replyTo(i.id)}
                      onRead={(read) => mark.mutate({ id: i.id, read })}
                    />
                  ))}
                </article>
              ))}
            </Section>
          )}
          {inbox.error ? (
            <div className="empty">{inbox.error.message}</div>
          ) : (
            inbox.data &&
            blocked.length + items.length === 0 && (
              <div className="empty">
                <div className="empty__title">Nothing waits for you</div>
                Tasks assigned to you or created by you, mentions and quotes show up here.
              </div>
            )
          )}
        </div>
      </div>
    </>
  );
}

interface ReplyState {
  open: boolean;
  toggle: () => void;
  close: () => void;
}

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="inbox__section">
      <div className="inbox__section-head">
        <h2 className="section-label">{title}</h2>
        <span className="faint">{hint}</span>
      </div>
      {children}
    </section>
  );
}

function TaskHead({ task, children }: { task: { key: string; title: string; status: InboxItem['task']['status'] }; children?: ReactNode }) {
  return (
    <div className="inbox__task">
      <span className="task-key">{task.key}</span>
      <Link to={`/tasks/${task.key}`} className="inbox__title">
        {task.title}
      </Link>
      <StatusBadge status={task.status} />
      {children}
    </div>
  );
}

function Blocked({ task: t, reply }: { task: BlockedTask; reply: ReplyState }) {
  const qc = useQueryClient();
  // The task stays blocked until its executor says otherwise at its next poll.
  const [resumed, setResumed] = useState(false);
  const resume = useMutation({
    mutationFn: () => api.activate(t.key),
    onSuccess: () => {
      setResumed(true);
      for (const queryKey of [['inbox'], ['task', t.key], ['tasks']]) void qc.invalidateQueries({ queryKey });
    },
  });
  const where = [t.agentName, t.executorName && `on ${t.executorName}`].filter(Boolean).join(', ');
  return (
    <article className="inbox__card inbox__card--blocked">
      <TaskHead task={{ ...t, status: 'blocked' }}>
        <span className="inbox__time" title={fullTime(t.since)}>
          {relativeTime(t.since)}
        </span>
      </TaskHead>
      <p className="inbox__reason">{t.reason ?? 'No reason was given.'}</p>
      <div className="inbox__where">{where || t.projectName}</div>
      {resume.error && <div className="form-error">{resume.error.message}</div>}
      {reply.open ? (
        <Composer
          taskKey={t.key}
          focusKey={t.key}
          placeholder="Write a reply. @ mentions a person."
          submitLabel="Reply"
          resume={t.onExecutor}
          onCancel={reply.close}
          onSent={(andResumed) => {
            reply.close();
            if (andResumed) setResumed(true);
          }}
        />
      ) : (
        <div className="inbox__actions">
          <button type="button" className="btn" onClick={reply.toggle}>
            <Reply size={14} /> Reply
          </button>
          {resumed && (
            <span className="inbox__resumed" role="status">
              <Check size={14} /> Resuming: waiting for {t.executorName ?? 'the executor'}
            </span>
          )}
          {t.onExecutor && !resumed && (
            <button type="button" className="btn" onClick={() => resume.mutate()} disabled={resume.isPending}>
              <Play size={13} /> Resume
            </button>
          )}
        </div>
      )}
    </article>
  );
}

const SAYS: Record<InboxItem['kind'], string> = {
  quote: 'quoted you',
  mention: 'mentioned you',
  comment: 'commented',
  assigned: 'assigned this task to you',
  done: 'finished the task',
  problem: 'reported a problem',
  reopened: 'reopened the issue',
};

function Item({ item: i, reply, onRead }: { item: InboxItem; reply: ReplyState; onRead: (read: boolean) => void }) {
  const m = i.message;
  const conversation = i.kind === 'quote' || i.kind === 'mention' || i.kind === 'comment';
  return (
    <div className={`inbox__item ${i.read ? 'inbox__item--read' : ''}`}>
      {i.kind === 'done' || i.kind === 'problem' || i.kind === 'reopened' ? (
        <span className={`avatar inbox__icon inbox__icon--${i.kind}`} aria-hidden="true">
          {i.kind === 'done' ? <Check size={14} /> : i.kind === 'reopened' ? <RotateCcw size={14} /> : <AlertTriangle size={14} />}
        </span>
      ) : (
        <Avatar name={m.author} />
      )}
      <div className="inbox__body">
        <div className="inbox__line">
          <span>
            <strong>{m.author}</strong> {SAYS[i.kind]}
          </span>
          <Link to={`/tasks/${i.task.key}#m-${m.n}`} className="inbox__when" title={fullTime(i.createdAt)}>
            {relativeTime(i.createdAt)}
          </Link>
          {!i.read && <span className="inbox__unread" role="img" aria-label="Unread" />}
        </div>
        {i.kind === 'quote' && m.quote && <QuoteBlock quote={m.quote} />}
        {(conversation || i.kind === 'problem' || i.kind === 'reopened') && (
          <div className="inbox__text">
            <MentionText text={m.excerpt} mentions={m.mentions} />
          </div>
        )}
        {reply.open && (
          <Composer
            taskKey={i.task.key}
            quote={{ n: m.n, author: m.author, excerpt: m.excerpt }}
            focusKey={i.id}
            placeholder="Write a reply. @ mentions a person."
            submitLabel="Reply"
            onCancel={reply.close}
            onSent={() => {
              reply.close();
              if (!i.read) onRead(true);
            }}
          />
        )}
      </div>
      <div className="inbox__buttons">
        {conversation && (
          <button type="button" className="btn btn--ghost btn--icon" title="Reply" aria-label="Reply" onClick={reply.toggle}>
            <Reply size={15} />
          </button>
        )}
        <button
          type="button"
          className="btn btn--ghost btn--icon"
          title={i.read ? 'Mark as unread' : 'Mark as read'}
          aria-label={i.read ? 'Mark as unread' : 'Mark as read'}
          onClick={() => onRead(!i.read)}
        >
          {i.read ? <Undo2 size={15} /> : <Check size={15} />}
        </button>
      </div>
    </div>
  );
}
