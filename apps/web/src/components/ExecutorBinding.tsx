import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Server } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, type Project } from '../api';
import { Dialog } from './Dialog';

/**
 * The project's executor, in the project header: which connected executor
 * works on it, and which of that executor's projects it maps to.
 */
export function ExecutorBinding({ project }: { project: Project }) {
  const qc = useQueryClient();
  const executors = useQuery({ queryKey: ['executors'], queryFn: api.executors });
  const [open, setOpen] = useState(false);
  const [executorId, setExecutorId] = useState(project.executorId ?? '');
  const [remoteId, setRemoteId] = useState(project.executorProjectId ?? '');

  const current = executors.data?.find((e) => e.id === project.executorId);
  const usable = executors.data?.filter((e) => !e.revokedAt) ?? [];
  const chosen = usable.find((e) => e.id === executorId);

  const save = useMutation({
    mutationFn: () => api.bindProject(project.slug, executorId || null, executorId ? remoteId || null : null),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', project.slug] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      setOpen(false);
    },
  });

  return (
    <>
      <button className="btn" onClick={() => setOpen(true)} title="The executor that works on this project">
        <span className={`status-dot ${current?.online ? 'status-dot--online' : ''}`} />
        {current ? (
          <>
            {current.name} <span className="faint mono">/ {project.executorProjectId}</span>
          </>
        ) : (
          <>
            <Server size={13} /> Link an executor
          </>
        )}
      </button>
      {open && (
        <Dialog
          title="Executor for this project"
          onClose={() => setOpen(false)}
          onSubmit={() => save.mutate()}
          submitLabel="Save"
          busy={save.isPending || (!!executorId && !remoteId)}
          error={save.error?.message}
        >
          {usable.length === 0 ? (
            <p className="muted" style={{ marginTop: 0 }}>
              No executor is connected yet. <Link to="/executors">Connect one</Link> first.
            </p>
          ) : (
            <>
              <label className="field">
                <span className="field__label">Executor</span>
                <select
                  className="select"
                  value={executorId}
                  onChange={(e) => {
                    setExecutorId(e.target.value);
                    setRemoteId('');
                  }}
                >
                  <option value="">None</option>
                  {usable.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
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
                    Tasks started here are created in this caretaker project, where its agents, repository and
                    phases apply.
                  </span>
                </label>
              )}
            </>
          )}
        </Dialog>
      )}
    </>
  );
}
