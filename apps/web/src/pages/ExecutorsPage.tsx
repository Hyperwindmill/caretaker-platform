import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Server } from 'lucide-react';
import { useState } from 'react';
import { api, type User } from '../api';
import { Dialog } from '../components/Dialog';
import { ListSearch } from '../components/Paging';
import { fullTime, relativeTime } from '../format';

/** Above this many, the list can be searched. */
const MANY = 10;

/** The person's own executors; all of them, with who connected each, for an administrator. */
export function ExecutorsPage({ publicUrl, user }: { publicUrl: string; user: User }) {
  const admin = user.role === 'admin';
  const [q, setQ] = useState('');
  const qc = useQueryClient();
  const executors = useQuery({ queryKey: ['executors'], queryFn: api.executors, refetchInterval: 15_000 });
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<{ token: string; endpoint: string } | null>(null);

  const wanted = q.trim().toLowerCase();
  const shown = executors.data?.filter((e) =>
    [e.name, e.instanceName, admin ? e.createdByName : null].some((v) => v?.toLowerCase().includes(wanted)),
  );

  const create = useMutation({
    mutationFn: () => api.createExecutor(name),
    onSuccess: (r) => {
      setCreated({ token: r.token, endpoint: r.endpoint });
      setCreating(false);
      setName('');
      void qc.invalidateQueries({ queryKey: ['executors'] });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeExecutor(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['executors'] }),
  });

  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Executors</h1>
        <div className="topbar__actions">
          {(executors.data?.length ?? 0) > MANY && (
            <ListSearch q={q} onSearch={setQ} label={admin ? 'Find by name or person' : 'Find by name'} />
          )}
          <button className="btn btn--primary" onClick={() => setCreating(true)}>
            <Plus size={14} /> Connect an executor
          </button>
        </div>
      </header>
      <div className="content content--padded">
        <p className="muted" style={{ marginTop: 0, maxWidth: 720 }}>
          An executor is a caretaker instance (or the caretaker-tasks board) that does the work on its own machine.
          It connects out to this tracker: nothing here ever reaches into your machines or repositories.{' '}
          {admin
            ? 'As an administrator you see everyone’s.'
            : 'You see the ones you connected: only you and the administrators can link them, start tasks on them or revoke them.'}
        </p>
        {created && (
          <div className="secret-box">
            <strong>Paste these in caretaker, Settings → Orchestration.</strong> The token is shown only now.
            <div className="field__hint" style={{ marginTop: 8 }}>
              Endpoint
            </div>
            <code>{created.endpoint}</code>
            <div className="field__hint">Token</div>
            <code>{created.token}</code>
            <button className="btn" onClick={() => setCreated(null)}>
              Done
            </button>
          </div>
        )}
        {executors.data?.length === 0 ? (
          <div className="empty">
            <div className="empty__title">No executors yet</div>
            Connect one to let agents work on this workspace's tasks.
          </div>
        ) : shown?.length === 0 ? (
          <div className="empty">
            <div className="empty__title">No executor matches</div>
            Try another name.
          </div>
        ) : (
          <div className="list">
            {shown?.map((e) => (
              <div key={e.id} className="list__row" style={{ opacity: e.revokedAt ? 0.5 : 1 }}>
                <span className={`status-dot ${e.online ? 'status-dot--online' : ''}`} />
                <Server size={16} className="faint" />
                <div style={{ minWidth: 0 }}>
                  <strong>{e.name}</strong>{' '}
                  <span className="task-key">{e.prefix}…</span>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {e.revokedAt
                      ? `Revoked ${relativeTime(e.revokedAt)}`
                      : e.version
                        ? `${e.instanceName ?? 'caretaker'} · ${e.version} · last seen ${e.lastSeenAt ? relativeTime(e.lastSeenAt) : 'never'}`
                        : 'Waiting for the first connection'}
                  </div>
                  {!e.revokedAt && e.remoteProjects.length > 0 && (
                    <div className="faint" style={{ fontSize: 12 }}>
                      Projects: {e.remoteProjects.map((p) => p.name).join(', ')}
                    </div>
                  )}
                </div>
                <span className="faint" style={{ marginLeft: 'auto', fontSize: 12 }} title={fullTime(e.createdAt)}>
                  created {relativeTime(e.createdAt)}
                  {admin && ` by ${e.createdByName ?? 'someone unknown'}`}
                </span>
                {!e.revokedAt && (
                  <button
                    className="btn btn--ghost btn--danger"
                    onClick={() => confirm(`Revoke ${e.name}? It will stop receiving work.`) && revoke.mutate(e.id)}
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      {creating && (
        <Dialog
          title="Connect an executor"
          onClose={() => setCreating(false)}
          onSubmit={() => create.mutate()}
          submitLabel="Create token"
          busy={create.isPending}
          error={create.error?.message}
        >
          <label className="field">
            <span className="field__label">Name</span>
            <input
              className="input"
              autoFocus
              placeholder="Ada's workstation"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <span className="field__hint">
              caretaker will register at {publicUrl}/orchestrator/v1 with the token you get next.
            </span>
          </label>
        </Dialog>
      )}
    </>
  );
}
