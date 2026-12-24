import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, type Group, type User } from '../api';
import { GroupAvatar } from '../components/bits';
import { Dialog } from '../components/Dialog';
import { ListSearch, Pager, useListAddress } from '../components/Paging';

/** What to read again when a group changes: who is in it decides what they see. */
export const GROUP_CHANGES = [['groups'], ['group'], ['members'], ['people'], ['access'], ['projects'], ['boards'], ['searches']];

/** Groups of people given access to projects and boards together. */
export function GroupsPage({ user }: { user: User }) {
  const navigate = useNavigate();
  const admin = user.role === 'admin';
  const { get, set, page, setPage } = useListAddress();
  const where = { q: get('q'), mine: get('mine') === 'true', page };
  const groups = useQuery({ queryKey: ['groups', where], queryFn: () => api.groups(where), placeholderData: keepPreviousData });
  const [creating, setCreating] = useState(false);
  const filtered = !!where.q || where.mine;

  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Groups</h1>
        <div role="group" aria-label="Show" className="inbox__filter">
          {[false, true].map((v) => (
            <button
              key={String(v)}
              type="button"
              className={`filter-chip ${where.mine === v ? 'filter-chip--on' : ''}`}
              aria-pressed={where.mine === v}
              onClick={() => set('mine', v ? 'true' : '')}
            >
              {v ? 'Mine' : 'All'}
            </button>
          ))}
        </div>
        <div className="topbar__actions">
          <ListSearch q={where.q} onSearch={(q) => set('q', q)} label="Find a group" />
          {admin && (
            <button className="btn btn--primary" onClick={() => setCreating(true)}>
              <Plus size={14} /> New group
            </button>
          )}
        </div>
      </header>
      <div className="content">
        <p className="muted people__intro">
          A group gives several people access to a private project or a board at once: add it from there. Its managers
          decide who is in it{admin ? '.' : ', administrators create it.'}
        </p>
        {groups.error && <div className="form-error" style={{ margin: '0 24px 14px' }}>{groups.error.message}</div>}
        {groups.data?.total === 0 ? (
          <div className="empty">
            <div className="empty__title">{filtered ? 'No group matches' : 'No groups yet'}</div>
            {filtered
              ? where.mine ? 'You may be in none: look among all of them.' : 'Try another name.'
              : 'Projects and boards can also be shared with people one by one.'}
          </div>
        ) : (
          groups.data && (
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th style={{ width: 120 }}>People</th>
                  <th style={{ width: 160 }} aria-label="Your part in it" />
                </tr>
              </thead>
              <tbody>
                {groups.data.groups.map((g) => (
                  <tr key={g.id} onClick={() => navigate(`/groups/${g.id}`)}>
                    <td>
                      <div className="people__name">
                        <GroupAvatar />
                        <div className="people__who">
                          <Link to={`/groups/${g.id}`} className="table__title" onClick={(e) => e.stopPropagation()}>
                            {g.name}
                          </Link>
                          {g.description && <div className="people__detail">{g.description}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="muted">{g.members}</td>
                    <td className="muted">{!admin && g.canManage && 'You manage it'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
        {groups.data && <Pager page={page} total={groups.data.total} onPage={setPage} />}
      </div>
      {creating && <GroupDialog group={null} onClose={() => setCreating(false)} onSaved={(g) => navigate(`/groups/${g.id}`)} />}
    </>
  );
}

export function GroupDialog({ group, onClose, onSaved }: { group: Group | null; onClose: () => void; onSaved?: (group: Group) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const save = useMutation({
    mutationFn: () => (group ? api.updateGroup(group.id, { name, description }) : api.createGroup({ name, description })),
    onSuccess: (saved) => {
      for (const queryKey of GROUP_CHANGES) void qc.invalidateQueries({ queryKey });
      onClose();
      onSaved?.(saved);
    },
  });
  return (
    <Dialog
      title={group ? 'Edit group' : 'New group'}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      submitLabel={group ? 'Save' : 'Create group'}
      busy={save.isPending || !name.trim()}
      error={save.error?.message}
    >
      <label className="field">
        <span className="field__label">Name</span>
        <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field" style={{ marginBottom: 0 }}>
        <span className="field__label">Description</span>
        <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
    </Dialog>
  );
}
