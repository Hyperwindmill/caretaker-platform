import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api';
import { Dialog } from '../components/Dialog';
import { fullTime, relativeTime } from '../format';

/**
 * Personal tokens for the MCP server. A token acts as you, with your access;
 * it is shown once and can be revoked here at any time.
 */
export function TokensPage() {
  const qc = useQueryClient();
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: api.tokens });
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<{ secret: string; mcpUrl: string } | null>(null);

  const create = useMutation({
    mutationFn: () => api.createToken(name),
    onSuccess: (r) => {
      setCreated({ secret: r.secret, mcpUrl: r.mcpUrl });
      setCreating(false);
      setName('');
      void qc.invalidateQueries({ queryKey: ['tokens'] });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeToken(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tokens'] }),
  });

  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Access tokens</h1>
        <div className="topbar__actions">
          <button className="btn btn--primary" onClick={() => setCreating(true)}>
            <Plus size={14} /> New token
          </button>
        </div>
      </header>
      <div className="content content--padded">
        <p className="muted" style={{ marginTop: 0, maxWidth: 720 }}>
          A personal token connects an MCP client, such as Claude Code, to this tracker. It acts as you: it reads and
          changes tasks, projects and agents with your access. Every change it makes is recorded under its name.
        </p>
        {created && (
          <div className="secret-box">
            <strong>Add the tracker to your MCP client.</strong> The token is shown only now.
            <div className="field__hint" style={{ marginTop: 8 }}>
              Claude Code
            </div>
            <code>
              claude mcp add --transport http caretaker {created.mcpUrl} --header "Authorization: Bearer {created.secret}"
            </code>
            <div className="field__hint">Any other client: Streamable HTTP at</div>
            <code>{created.mcpUrl}</code>
            <div className="field__hint">with the header</div>
            <code>Authorization: Bearer {created.secret}</code>
            <button className="btn" onClick={() => setCreated(null)}>
              Done
            </button>
          </div>
        )}
        {tokens.data?.length === 0 ? (
          <div className="empty">
            <div className="empty__title">No tokens yet</div>
            Create one to connect an MCP client.
          </div>
        ) : (
          <div className="list">
            {tokens.data?.map((t) => (
              <div key={t.id} className="list__row" style={{ opacity: t.revokedAt ? 0.5 : 1 }}>
                <KeyRound size={16} className="faint" />
                <div style={{ minWidth: 0 }}>
                  <strong>{t.name}</strong> <span className="task-key">{t.prefix}…</span>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {t.revokedAt
                      ? `Revoked ${relativeTime(t.revokedAt)}`
                      : t.lastUsedAt
                        ? `Last used ${relativeTime(t.lastUsedAt)}`
                        : 'Never used'}
                  </div>
                </div>
                <span className="faint" style={{ marginLeft: 'auto', fontSize: 12 }} title={fullTime(t.createdAt)}>
                  created {relativeTime(t.createdAt)}
                </span>
                {!t.revokedAt && (
                  <button
                    className="btn btn--ghost btn--danger"
                    onClick={() => confirm(`Revoke ${t.name}? Clients using it stop working.`) && revoke.mutate(t.id)}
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
          title="New access token"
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
              placeholder="Claude Code on my laptop"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <span className="field__hint">Recorded in the audit log next to every change it makes.</span>
          </label>
        </Dialog>
      )}
    </>
  );
}
