import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api, type User } from '../api';
import { Avatar } from '../components/bits';
import { ListSearch, Pager, useListAddress } from '../components/Paging';
import { fullTime, relativeTime, ROLE_LABELS } from '../format';

const GROUPS_SHOWN = 2;

/** Everyone who signed in at least once. Administrators change roles and deactivate. */
export function UsersPage({ user }: { user: User }) {
  const qc = useQueryClient();
  const { get, set, page, setPage } = useListAddress();
  const where = { q: get('q'), role: get('role'), status: get('status'), page };
  const members = useQuery({
    queryKey: ['members', where],
    queryFn: () => api.members(where),
    placeholderData: keepPreviousData,
  });
  const admin = user.role === 'admin';
  const update = useMutation({
    mutationFn: ({ id, ...patch }: { id: string; role?: 'admin' | 'member'; active?: boolean }) => api.updateMember(id, patch),
    // Also after a refusal: the select goes back to what is stored.
    onSettled: () => {
      for (const queryKey of [['members'], ['people'], ['me'], ['projects'], ['group']]) void qc.invalidateQueries({ queryKey });
    },
  });
  const error = update.error ?? members.error;

  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Users</h1>
        <div className="topbar__actions">
          <ListSearch q={where.q} onSearch={(q) => set('q', q)} label={admin ? 'Find by name or email' : 'Find by name'} />
        </div>
      </header>
      <div className="filters">
        <select className="select select--inline" aria-label="Role" value={where.role} onChange={(e) => set('role', e.target.value)}>
          <option value="">Any role</option>
          <option value="admin">{ROLE_LABELS.admin}</option>
          <option value="member">{ROLE_LABELS.member}</option>
        </select>
        <select className="select select--inline" aria-label="Status" value={where.status} onChange={(e) => set('status', e.target.value)}>
          <option value="">Active and deactivated</option>
          <option value="active">Active</option>
          <option value="deactivated">Deactivated</option>
        </select>
      </div>
      <div className="content">
        <p className="muted people__intro">
          People appear here the first time they sign in with your identity provider. Their role is set here, not by the
          provider: administrators manage users and groups, and see every project.
        </p>
        {error && <div className="form-error" style={{ margin: '0 24px 14px' }}>{error.message}</div>}
        {members.data?.total === 0 ? (
          <div className="empty">
            <div className="empty__title">Nobody matches</div>
            Try another name or fewer filters.
          </div>
        ) : (
          members.data && (
            <table className="table table--still">
              <thead>
                <tr>
                  <th>Name</th>
                  <th style={{ width: '26%' }}>Groups</th>
                  <th className="users__seen">Last sign-in</th>
                  <th style={{ width: 140 }}>Role</th>
                  {admin && <th style={{ width: 110 }} aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {members.data.members.map((m) => {
                  const self = m.id === user.userId;
                  const more = m.groups.slice(GROUPS_SHOWN);
                  return (
                    <tr key={m.id} className={m.active ? undefined : 'row--archived'}>
                      <td>
                        <div className="people__name">
                          <Avatar name={m.name} />
                          <div className="people__who">
                            <strong>{m.name}</strong>
                            {self && <span className="faint"> (you)</span>}
                            {m.email && <div className="people__detail">{m.email}</div>}
                          </div>
                        </div>
                      </td>
                      <td>
                        {m.groups.slice(0, GROUPS_SHOWN).map((g) => (
                          <Link key={g.id} to={`/groups/${g.id}`} className="label-chip">
                            {g.name}
                          </Link>
                        ))}
                        {more.length > 0 && (
                          <span className="faint" title={more.map((g) => g.name).join(', ')}>
                            and {more.length} more
                          </span>
                        )}
                      </td>
                      <td className="muted users__seen" title={m.lastLoginAt ? fullTime(m.lastLoginAt) : undefined}>
                        {m.active ? (m.lastLoginAt ? relativeTime(m.lastLoginAt) : 'Never') : 'Deactivated'}
                      </td>
                      <td>
                        {admin && m.active ? (
                          <select
                            className="select select--inline"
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
                          <span className="muted">{ROLE_LABELS[m.role]}</span>
                        )}
                      </td>
                      {admin && (
                        <td>
                          <div className="people__actions">
                            <button
                              className={`btn btn--ghost ${m.active ? 'btn--danger' : ''}`}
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
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        )}
        {members.data && <Pager page={page} total={members.data.total} onPage={setPage} />}
      </div>
    </>
  );
}
