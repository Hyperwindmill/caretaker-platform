import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api, type User } from '../api';
import { Avatar } from '../components/bits';
import { fullTime, relativeTime, ROLE_LABELS } from '../format';

/** Everyone who signed in at least once. Administrators change roles and deactivate. */
export function UsersPage({ user }: { user: User }) {
  const qc = useQueryClient();
  const members = useQuery({ queryKey: ['members'], queryFn: api.members });
  const admin = user.role === 'admin';
  const update = useMutation({
    mutationFn: ({ id, ...patch }: { id: string; role?: 'admin' | 'member'; active?: boolean }) => api.updateMember(id, patch),
    // Also after a refusal: the select goes back to what is stored.
    onSettled: () => {
      for (const queryKey of [['members'], ['people'], ['me'], ['projects']]) void qc.invalidateQueries({ queryKey });
    },
  });

  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Users</h1>
      </header>
      <div className="content content--padded">
        <p className="muted" style={{ marginTop: 0, maxWidth: 720 }}>
          People appear here the first time they sign in with your identity provider. Their role is set here, not by the
          provider: administrators manage users and groups, and see every project.
        </p>
        {(update.error ?? members.error) && <div className="form-error">{(update.error ?? members.error)!.message}</div>}
        <div className="list">
          {members.data?.map((m) => {
            const self = m.id === user.userId;
            return (
              <div key={m.id} className="list__row" style={{ opacity: m.active ? 1 : 0.55 }}>
                <Avatar name={m.name} />
                <div className="users__who">
                  <strong>{m.name}</strong>
                  {self && <span className="faint"> (you)</span>}
                  {m.email && <div className="muted users__email">{m.email}</div>}
                </div>
                <div className="users__groups">
                  {m.groups.map((g) => (
                    <Link key={g.id} to="/groups" className="label-chip">
                      {g.name}
                    </Link>
                  ))}
                </div>
                <span className="faint users__seen" title={m.lastLoginAt ? fullTime(m.lastLoginAt) : undefined}>
                  {m.active ? (m.lastLoginAt ? `signed in ${relativeTime(m.lastLoginAt)}` : 'never signed in') : 'deactivated'}
                </span>
                {admin && m.active ? (
                  <select
                    className="select select--inline users__role"
                    aria-label={`Role of ${m.name}`}
                    value={m.role}
                    disabled={update.isPending}
                    onChange={(e) => {
                      const role = e.target.value as 'admin' | 'member';
                      if (!self || confirm('Stop being an administrator? Another one must give the role back.')) {
                        update.mutate({ id: m.id, role });
                      }
                    }}
                  >
                    <option value="admin">{ROLE_LABELS.admin}</option>
                    <option value="member">{ROLE_LABELS.member}</option>
                    {m.role === 'viewer' && <option value="viewer">{ROLE_LABELS.viewer}</option>}
                  </select>
                ) : (
                  <span className="muted users__role">{ROLE_LABELS[m.role]}</span>
                )}
                {admin && (
                  <button
                    className={`btn btn--ghost users__toggle ${m.active ? 'btn--danger' : ''}`}
                    disabled={self || update.isPending}
                    title={self ? 'Another administrator can deactivate you' : undefined}
                    onClick={() => {
                      if (!m.active) update.mutate({ id: m.id, active: true });
                      else if (confirm(`Deactivate ${m.name}? They are signed out and their access tokens stop working. What they wrote stays.`)) {
                        update.mutate({ id: m.id, active: false });
                      }
                    }}
                  >
                    {m.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
