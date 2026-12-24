import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Pencil, Trash2, UserPlus, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type GroupRole, type User } from '../api';
import { Avatar } from '../components/bits';
import { InviteDialog, OPENS } from '../components/InviteDialog';
import { ListSearch, Pager, useListAddress } from '../components/Paging';
import { fullTime, relativeTime } from '../format';
import { GROUP_CHANGES, GroupDialog } from './GroupsPage';

const ROLES = { member: 'Member', manager: 'Manager', viewer: 'Viewer', editor: 'Editor' };

/** One group: who is in it, and what it opens to them. */
export function GroupPage({ user }: { user: User }) {
  const { id } = useParams() as { id: string };
  const qc = useQueryClient();
  const navigate = useNavigate();
  const admin = user.role === 'admin';
  const { get, set, page, setPage } = useListAddress();
  const showAccess = get('show') === 'access';
  const where = { q: get('q'), page };
  const [dialog, setDialog] = useState<'invite' | 'edit' | null>(null);

  const group = useQuery({ queryKey: ['group', id], queryFn: () => api.group(id) });
  const members = useQuery({
    queryKey: ['group', id, 'members', where],
    queryFn: () => api.groupMembers(id, where),
    placeholderData: keepPreviousData,
    enabled: !showAccess,
  });
  const access = useQuery({ queryKey: ['group', id, 'access'], queryFn: () => api.groupAccess(id) });
  const refresh = (keys = GROUP_CHANGES) => {
    for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
  };
  // Also after a refusal: the select goes back to what is stored.
  const change = useMutation({ mutationFn: (run: () => Promise<unknown>) => run(), onSettled: () => refresh() });
  const remove = useMutation({
    mutationFn: () => api.deleteGroup(id),
    onSuccess: () => {
      navigate('/groups', { replace: true });
      refresh(GROUP_CHANGES.filter(([k]) => k !== 'group'));
    },
  });

  if (group.error) return <div className="empty">{group.error.message}</div>;
  if (!group.data) return null;
  const g = group.data;
  const manages = g.canManage;
  const error = change.error ?? remove.error ?? members.error ?? access.error;

  return (
    <>
      <header className="topbar">
        <div>
          <div className="topbar__crumbs">
            <Link to="/groups">Groups</Link> /
          </div>
          <h1 className="topbar__title">{g.name}</h1>
        </div>
        <div className="topbar__actions">
          {!showAccess && <ListSearch key={id} q={where.q} onSearch={(q) => set('q', q)} label={admin ? 'Find by name or email' : 'Find by name'} />}
          {admin && (
            <>
              <button className="btn btn--icon" title="Edit the group" aria-label="Edit the group" onClick={() => setDialog('edit')}>
                <Pencil size={14} />
              </button>
              <button
                className="btn btn--icon btn--danger"
                title="Delete the group"
                aria-label="Delete the group"
                disabled={remove.isPending}
                onClick={() => confirm(`Delete ${g.name}? Its people lose the projects and boards they see only through it.`) && remove.mutate()}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
          {manages && (
            <button className="btn btn--primary" onClick={() => setDialog('invite')}>
              <UserPlus size={14} /> Invite people
            </button>
          )}
        </div>
      </header>
      <div className="filters" role="group" aria-label="Show">
        <button className={`filter-chip ${showAccess ? '' : 'filter-chip--on'}`} aria-pressed={!showAccess} onClick={() => set('show', '')}>
          People {g.members}
        </button>
        <button className={`filter-chip ${showAccess ? 'filter-chip--on' : ''}`} aria-pressed={showAccess} onClick={() => set('show', 'access')}>
          Gives access to {access.data?.length ?? ''}
        </button>
      </div>
      <div className="content">
        {g.description && <p className="muted people__intro">{g.description}</p>}
        {error && <div className="form-error" style={{ margin: '14px 24px' }}>{error.message}</div>}

        {showAccess && access.data && (
          access.data.length === 0 ? (
            <div className="empty">
              <div className="empty__title">Nothing you can see</div>
              Give the group access from a project, a board or a saved search.
            </div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th style={{ width: 160 }}>Kind</th>
                  <th style={{ width: 160 }}>The group is</th>
                </tr>
              </thead>
              <tbody>
                {access.data.map((a) => {
                  const { icon: Icon, label, path } = OPENS[a.kind];
                  return (
                    <tr key={`${a.kind}:${a.id}`} onClick={() => navigate(path + a.id)}>
                      <td>
                        <span className="group__opens">
                          <Icon size={15} color="var(--accent-cyan)" />
                          <Link to={path + a.id} className="table__title" onClick={(e) => e.stopPropagation()}>
                            {a.name}
                          </Link>
                          {a.private && <Lock size={12} aria-label="Private" color="var(--text-faint)" />}
                        </span>
                      </td>
                      <td className="muted">{label}</td>
                      <td className="muted">{ROLES[a.role]}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        )}

        {!showAccess && members.data && (
          members.data.total === 0 ? (
            <div className="empty">
              <div className="empty__title">{where.q ? 'Nobody matches' : 'Nobody yet'}</div>
              {where.q ? 'Try another name.' : manages ? 'Invite the first people.' : 'Its managers invite people.'}
            </div>
          ) : (
            <>
              <table className="table table--still">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th style={{ width: '30%' }}>Invited</th>
                    <th style={{ width: 150 }}>Role</th>
                    {manages && <th style={{ width: 70 }} aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {members.data.members.map((m) => (
                    <tr key={m.id} className={m.active ? undefined : 'row--archived'}>
                      <td>
                        <div className="people__name">
                          <Avatar name={m.name} />
                          <div className="people__who">
                            <strong>{m.name}</strong>
                            {m.id === user.userId && <span className="faint"> (you)</span>}
                            {!m.active && <span className="faint"> (deactivated)</span>}
                            {m.email && <div className="people__detail">{m.email}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="muted" title={fullTime(m.invitedAt)}>
                        {relativeTime(m.invitedAt)}
                        {m.invitedBy && ` by ${m.invitedBy}`}
                      </td>
                      <td>
                        {manages ? (
                          <select
                            className="select select--inline"
                            aria-label={`Role of ${m.name}`}
                            value={m.role}
                            disabled={change.isPending}
                            onChange={(e) => {
                              const role = e.target.value as GroupRole;
                              change.mutate(() => api.setGroupRole(id, m.id, role));
                            }}
                          >
                            <option value="member">{ROLES.member}</option>
                            <option value="manager">{ROLES.manager}</option>
                          </select>
                        ) : (
                          <span className="muted">{ROLES[m.role]}</span>
                        )}
                      </td>
                      {manages && (
                        <td>
                          <div className="people__actions">
                            <button
                              className="btn btn--ghost btn--icon"
                              aria-label={`Remove ${m.name}`}
                              title="Remove from the group"
                              disabled={change.isPending}
                              onClick={() =>
                                confirm(`Remove ${m.name} from ${g.name}? They lose what they see only through it.`) &&
                                change.mutate(() => api.removeFromGroup(id, m.id))
                              }
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pager page={page} total={members.data.total} onPage={setPage} />
            </>
          )
        )}
      </div>
      {dialog === 'invite' && <InviteDialog group={g} onClose={() => setDialog(null)} />}
      {dialog === 'edit' && <GroupDialog group={g} onClose={() => setDialog(null)} />}
    </>
  );
}
