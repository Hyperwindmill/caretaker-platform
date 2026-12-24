import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { useState } from 'react';
import { api, type Group, type User } from '../api';
import { Dialog } from '../components/Dialog';

/** Groups of people given access to projects and boards together. Administrators change them. */
export function GroupsPage({ user }: { user: User }) {
  const qc = useQueryClient();
  const admin = user.role === 'admin';
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups });
  const people = useQuery({ queryKey: ['people'], queryFn: () => api.people(), enabled: admin });
  const [editing, setEditing] = useState<Group | 'new' | null>(null);
  const change = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => {
      for (const queryKey of [['groups'], ['members'], ['people'], ['access'], ['projects']]) void qc.invalidateQueries({ queryKey });
    },
  });

  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Groups</h1>
        {admin && (
          <div className="topbar__actions">
            <button className="btn btn--primary" onClick={() => setEditing('new')}>
              <Plus size={14} /> New group
            </button>
          </div>
        )}
      </header>
      <div className="content content--padded">
        <p className="muted" style={{ marginTop: 0, maxWidth: 720 }}>
          A group gives several people access to a private project or a board at once: add it from there.
          {!admin && ' Administrators manage groups.'}
        </p>
        {(change.error ?? groups.error) && <div className="form-error">{(change.error ?? groups.error)!.message}</div>}
        {groups.data?.length === 0 ? (
          <div className="empty">
            <div className="empty__title">No groups yet</div>
            Projects and boards can also be shared with people one by one.
          </div>
        ) : (
          <div className="list">
            {groups.data?.map((g) => {
              const addable = people.data?.filter((p) => !g.members.some((m) => m.id === p.id)) ?? [];
              return (
                <div key={g.id} className="list__row">
                  <Users size={16} color="var(--accent-cyan)" style={{ flexShrink: 0 }} />
                  <div className="groups__body">
                    <strong>{g.name}</strong>
                    {g.description && <span className="muted"> · {g.description}</span>}
                    <div className="groups__members">
                      {g.members.map((m) => (
                        <span key={m.id} className="label-chip groups__member">
                          {m.name}
                          {admin && (
                            <button
                              type="button"
                              aria-label={`Remove ${m.name} from ${g.name}`}
                              disabled={change.isPending}
                              onClick={() => change.mutate(() => api.removeFromGroup(g.id, m.id))}
                            >
                              <X size={12} />
                            </button>
                          )}
                        </span>
                      ))}
                      {g.members.length === 0 && !admin && <span className="faint">Nobody yet</span>}
                      {admin && addable.length > 0 && (
                        <select
                          className="select select--inline groups__add"
                          aria-label={`Add a person to ${g.name}`}
                          value=""
                          disabled={change.isPending}
                          onChange={(e) => {
                            const id = e.target.value;
                            if (id) change.mutate(() => api.addToGroup(g.id, id));
                          }}
                        >
                          <option value="">Add a person…</option>
                          {addable.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                  {admin && (
                    <>
                      <button className="btn btn--ghost btn--icon" aria-label={`Edit ${g.name}`} onClick={() => setEditing(g)}>
                        <Pencil size={14} />
                      </button>
                      <button
                        className="btn btn--ghost btn--icon btn--danger"
                        aria-label={`Delete ${g.name}`}
                        disabled={change.isPending}
                        onClick={() =>
                          confirm(`Delete ${g.name}? Its people lose the projects and boards they see only through it.`) &&
                          change.mutate(() => api.deleteGroup(g.id))
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {editing && <GroupDialog group={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function GroupDialog({ group, onClose }: { group: Group | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const save = useMutation({
    mutationFn: () => (group ? api.updateGroup(group.id, { name, description }) : api.createGroup({ name, description })),
    onSuccess: () => {
      for (const queryKey of [['groups'], ['members'], ['access']]) void qc.invalidateQueries({ queryKey });
      onClose();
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
