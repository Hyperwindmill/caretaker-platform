import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { api, type User } from '../api';
import { SourceTag } from '../components/bits';
import { fullTime, relativeTime } from '../format';

/** Where external tasks come from. Everyone sees which connectors there are; administrators change them. */
export function ConnectorsPage({ user }: { user: User }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const admin = user.role === 'admin';
  const connectors = useQuery({
    queryKey: ['connectors'],
    queryFn: api.connectors,
    refetchInterval: (q) => (q.state.data?.connectors.some((c) => c.syncing) ? 2000 : 30_000),
  });
  const refresh = () => {
    for (const queryKey of [['connectors'], ['tasks'], ['cards'], ['milestones']]) void qc.invalidateQueries({ queryKey });
  };
  const sync = useMutation({ mutationFn: api.syncConnector, onSuccess: refresh });
  const remove = useMutation({ mutationFn: api.deleteConnector, onSuccess: refresh });
  const error = sync.error ?? remove.error ?? connectors.error;
  const off = connectors.data?.enabled === false;

  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Connectors</h1>
        {admin && (
          <div className="topbar__actions">
            <button className="btn btn--primary" disabled={off} onClick={() => navigate('/connectors/new')}>
              <Plus size={14} /> New connector
            </button>
          </div>
        )}
      </header>
      <div className="content content--padded">
        <p className="muted" style={{ marginTop: 0, maxWidth: 720 }}>
          A connector brings issues from another tracker in here as external tasks, and keeps their title, text and
          comments up to date. It only reads: nothing is ever written to the other side.
          {!admin && ' Administrators manage connectors.'}
        </p>
        {off && (
          <div className="notice-banner">
            <strong>Connectors are off.</strong> Their tokens are stored encrypted, and this tracker has no key for it: whoever
            runs it sets <code>SECRETS_KEY</code>.
          </div>
        )}
        {error && <div className="form-error">{error.message}</div>}
        {connectors.data?.connectors.length === 0 ? (
          <div className="empty">
            <div className="empty__title">No connectors yet</div>
            Add one to work here on the issues of a YouTrack.
          </div>
        ) : (
          <div className="list">
            {connectors.data?.connectors.map((c) => (
              <div key={c.id} className="list__row connector">
                <div className="connector__body">
                  <div className="connector__head">
                    <SourceTag type={c.type} name={c.name} />
                    <span className="muted">
                      into <Link to={`/projects/${c.projectSlug}`}>{c.projectName}</Link>
                    </span>
                  </div>
                  {c.query !== undefined && (
                    <>
                      <code className="connector__query">{c.query}</code>
                      <div className="faint connector__where">{c.baseUrl}</div>
                    </>
                  )}
                </div>
                {c.tasks !== undefined && (
                  <div className="connector__state">
                    {c.lastError && (
                      <div className="connector__error">
                        <AlertTriangle size={14} /> <span>{c.lastError}</span>
                      </div>
                    )}
                    <div className={c.lastError ? 'muted' : undefined}>
                      {c.tasks} {c.tasks === 1 ? 'task' : 'tasks'}
                      <span className="muted" title={c.syncedAt ? fullTime(c.syncedAt) : undefined}>
                        {' · '}
                        {c.syncing ? 'Syncing…' : c.syncedAt ? `synced ${relativeTime(c.syncedAt)}` : 'not synced yet'}
                      </span>
                    </div>
                  </div>
                )}
                {admin && (
                  <div className="connector__actions">
                    <button className="btn" disabled={off || c.syncing || sync.isPending} onClick={() => sync.mutate(c.id)}>
                      <RefreshCw size={13} /> Sync now
                    </button>
                    <button
                      className="btn btn--ghost btn--icon"
                      aria-label={`Edit ${c.name}`}
                      disabled={off}
                      onClick={() => navigate(`/connectors/${c.id}`)}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      className="btn btn--ghost btn--icon btn--danger"
                      aria-label={`Remove ${c.name}`}
                      disabled={remove.isPending}
                      onClick={() =>
                        confirm(
                          `Remove ${c.name}? Its tasks stay, with the link to the original, and are no longer updated. A new connector for the same issues imports them again.`,
                        ) && remove.mutate(c.id)
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
