import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Server, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, type Project } from '../api';
import { Dialog } from './Dialog';

/**
 * The project's executors, in the project header: which connected executors
 * its tasks can go to, the project each one uses there, and the default a
 * task goes to when it is activated without choosing. Administrators link any
 * executor; anyone else one of their own, to a project that has none.
 */
export function ExecutorBinding({ project }: { project: Project }) {
  const qc = useQueryClient();
  const executors = useQuery({ queryKey: ['executors'], queryFn: api.executors });
  const admin = useQuery({ queryKey: ['me'], queryFn: api.me }).data?.user.role === 'admin';
  const [open, setOpen] = useState(false);
  const [executorId, setExecutorId] = useState('');
  const [remoteId, setRemoteId] = useState('');

  const linked = new Set(project.executors.map((l) => l.executorId));
  const canAdd = admin || project.executors.length === 0;
  const addable = executors.data?.filter((e) => !e.revokedAt && !linked.has(e.id)) ?? [];
  const chosen = addable.find((e) => e.id === executorId);
  const fallback = project.executors.find((l) => l.executorId === project.defaultExecutorId);
  // The default is changed only from and to an executor one manages.
  const canMoveDefault = !fallback || fallback.canManage;

  const saved = (p: Project) => {
    qc.setQueryData(['project', project.slug], p);
    void qc.invalidateQueries({ queryKey: ['projects'] });
  };
  const add = useMutation({
    mutationFn: () => api.linkExecutor(project.slug, executorId, remoteId),
    onSuccess: (p) => {
      saved(p);
      setExecutorId('');
      setRemoteId('');
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => api.unlinkExecutor(project.slug, id), onSuccess: saved });
  const makeDefault = useMutation({
    mutationFn: (id: string) => api.setDefaultExecutor(project.slug, id),
    onSuccess: saved,
  });
  const error = add.error ?? remove.error ?? makeDefault.error;

  return (
    <>
      <button className="btn" onClick={() => setOpen(true)} title="The executors that work on this project">
        <span className={`status-dot ${fallback?.online ? 'status-dot--online' : ''}`} />
        {fallback ? (
          <>
            {fallback.name} <span className="faint mono">/ {fallback.executorProjectId}</span>
            {project.executors.length > 1 && <span className="faint">+{project.executors.length - 1}</span>}
          </>
        ) : project.executors.length > 0 ? (
          <>
            <Server size={13} /> {project.executors.length} executors
          </>
        ) : (
          <>
            <Server size={13} /> Link an executor
          </>
        )}
      </button>
      {open && (
        <Dialog
          title="Executors for this project"
          onClose={() => setOpen(false)}
          onSubmit={() => (chosen && remoteId ? add.mutate() : setOpen(false))}
          submitLabel={chosen ? 'Link' : 'Done'}
          busy={add.isPending || (!!chosen && !remoteId)}
          error={error?.message}
        >
          {project.executors.length > 0 && (
            <div className="list" style={{ marginBottom: 16 }}>
              {project.executors.map((l) => {
                const isDefault = l.executorId === project.defaultExecutorId;
                return (
                  <div key={l.executorId} className="list__row">
                    <span className={`status-dot ${l.online ? 'status-dot--online' : ''}`} />
                    <div style={{ minWidth: 0 }}>
                      <strong>{l.name}</strong> <span className="faint mono">/ {l.executorProjectId}</span>
                      {l.revoked && <span className="faint"> (revoked)</span>}
                    </div>
                    <span style={{ marginLeft: 'auto' }} />
                    {isDefault ? (
                      <span className="badge" title="Tasks go here unless another executor is chosen">
                        Default
                      </span>
                    ) : canMoveDefault && l.canManage ? (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        disabled={makeDefault.isPending || l.revoked}
                        onClick={() => makeDefault.mutate(l.executorId)}
                      >
                        Make default
                      </button>
                    ) : null}
                    {l.canManage && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--icon"
                        aria-label={`Remove ${l.name}`}
                        title="Remove from this project. Tasks already sent there stay on it."
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(l.executorId)}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {!canAdd ? (
            <p className="muted" style={{ marginTop: 0 }}>
              Only an administrator can add another executor
              {project.executors.some((l) => !l.canManage) ? ', or change one that is not yours' : ''}.
            </p>
          ) : executors.data && executors.data.filter((e) => !e.revokedAt).length === 0 ? (
            <p className="muted" style={{ marginTop: 0 }}>
              {admin ? 'No executor is connected yet.' : 'You have no executor yet.'} <Link to="/executors">Connect one</Link> first.
            </p>
          ) : addable.length === 0 ? (
            <p className="muted" style={{ marginTop: 0 }}>
              Every connected executor is linked. <Link to="/executors">Connect another</Link> to add it.
            </p>
          ) : (
            <>
              <label className="field">
                <span className="field__label">{project.executors.length ? 'Add an executor' : 'Executor'}</span>
                <select
                  className="select"
                  value={executorId}
                  onChange={(e) => {
                    setExecutorId(e.target.value);
                    setRemoteId('');
                  }}
                >
                  <option value="">Choose…</option>
                  {addable.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                      {admin && e.createdByName ? ` · ${e.createdByName}` : ''}
                      {e.online ? '' : ' (offline)'}
                    </option>
                  ))}
                </select>
              </label>
              {chosen && (
                <label className="field">
                  <span className="field__label">Project on {chosen.name}</span>
                  {chosen.remoteProjects.length > 0 ? (
                    <select className="select" value={remoteId} onChange={(e) => setRemoteId(e.target.value)}>
                      <option value="">Choose…</option>
                      {chosen.remoteProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.id})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="input mono"
                      placeholder="project id in caretaker"
                      value={remoteId}
                      onChange={(e) => setRemoteId(e.target.value)}
                    />
                  )}
                  <span className="field__hint">
                    Tasks sent to {chosen.name} are created in this caretaker project, where its agents, repository and
                    phases apply.
                  </span>
                </label>
              )}
              <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>
                Each task chooses its executor when it is activated, the default unless another is picked, and stays
                on it.
              </p>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}
