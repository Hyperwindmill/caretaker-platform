import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, Lock, Users, X } from 'lucide-react';
import { useState } from 'react';
import { api, type AccessEntry, type Project, type ProjectAccess, type ProjectRole, type ProjectVisibility } from '../api';
import { Avatar } from './bits';
import { Dialog } from './Dialog';

/** Who sees the project, in its header. Managers and administrators change it, the others read it. */
export function ProjectAccessButton({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const hidden = project.visibility === 'private';
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)} title="Who sees this project">
        {hidden ? <Lock size={13} /> : <Globe size={13} />} {hidden ? 'Private' : 'Workspace'}
      </button>
      {open && <AccessDialog project={project} onClose={() => setOpen(false)} />}
    </>
  );
}

function AccessDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const { slug } = project;
  const qc = useQueryClient();
  const access = useQuery({ queryKey: ['access', slug], queryFn: () => api.projectAccess(slug) });
  const canManage = !!access.data?.canManage;
  const people = useQuery({ queryKey: ['people'], queryFn: () => api.people(), enabled: canManage });
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups, enabled: canManage });
  const change = useMutation({
    mutationFn: (run: () => Promise<ProjectAccess>) => run(),
    onSuccess: (next) => {
      qc.setQueryData(['access', slug], next);
      for (const queryKey of [['project', slug], ['projects'], ['people']]) void qc.invalidateQueries({ queryKey });
    },
  });

  const entries = access.data?.entries ?? [];
  const listed = new Set(entries.map((e) => `${e.kind}:${e.id}`));
  const addableGroups = groups.data?.filter((g) => !listed.has(`group:${g.id}`)) ?? [];
  const addablePeople = people.data?.filter((p) => !listed.has(`user:${p.id}`)) ?? [];
  const hidden = access.data?.visibility === 'private';
  const add = (value: string) => {
    const [kind, id] = value.split(':') as [AccessEntry['kind'], string];
    change.mutate(() => api.grantAccess(slug, { kind, id, role: 'member' }));
  };

  return (
    <Dialog
      title={`Who sees ${project.name}`}
      onClose={onClose}
      onSubmit={onClose}
      submitLabel="Done"
      noCancel
      error={(change.error ?? access.error)?.message}
    >
      {access.data && (
        <>
          <label className="field">
            <span className="field__label">Visibility</span>
            <select
              className="select"
              value={access.data.visibility}
              disabled={!canManage || change.isPending}
              onChange={(e) => {
                const visibility = e.target.value as ProjectVisibility;
                change.mutate(() => api.setVisibility(slug, visibility));
              }}
            >
              <option value="workspace">Everyone in the workspace</option>
              <option value="private">Only who is given access</option>
            </select>
            <span className="field__hint">
              {hidden
                ? 'The people and groups below see the project and work on its tasks. Administrators always do.'
                : 'Everyone sees the project and works on its tasks. The people and groups below keep their access if it becomes private.'}
            </span>
          </label>

          {entries.length > 0 && (
            <div className="list" style={{ marginBottom: 14 }}>
              {entries.map((e) => (
                <div key={`${e.kind}:${e.id}`} className="list__row access__row">
                  {e.kind === 'group' ? (
                    <span className="avatar access__group" aria-label="Group">
                      <Users size={13} />
                    </span>
                  ) : (
                    <Avatar name={e.name} />
                  )}
                  <span className="access__name">
                    {e.name}
                    {!e.active && <span className="faint"> (deactivated)</span>}
                  </span>
                  <select
                    className="select select--inline"
                    aria-label={`Role of ${e.name}`}
                    value={e.role}
                    disabled={!canManage || change.isPending || !e.active}
                    onChange={(ev) => {
                      const role = ev.target.value as ProjectRole;
                      change.mutate(() => api.grantAccess(slug, { ...e, role }));
                    }}
                  >
                    <option value="member">Member</option>
                    <option value="manager">Manager</option>
                  </select>
                  {canManage && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--icon"
                      aria-label={`Remove ${e.name}`}
                      disabled={change.isPending}
                      onClick={() => change.mutate(() => api.revokeAccess(slug, e))}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {canManage ? (
            <label className="field" style={{ marginBottom: 0 }}>
              <span className="field__label">Give access</span>
              <select
                className="select"
                value=""
                disabled={change.isPending || addableGroups.length + addablePeople.length === 0}
                onChange={(e) => e.target.value && add(e.target.value)}
              >
                <option value="">Choose a group or a person…</option>
                {addableGroups.length > 0 && (
                  <optgroup label="Groups">
                    {addableGroups.map((g) => (
                      <option key={g.id} value={`group:${g.id}`}>
                        {g.name} ({g.members.length})
                      </option>
                    ))}
                  </optgroup>
                )}
                {addablePeople.length > 0 && (
                  <optgroup label="People">
                    {addablePeople.map((p) => (
                      <option key={p.id} value={`user:${p.id}`}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <span className="field__hint">Managers also decide who sees the project.</span>
            </label>
          ) : (
            <p className="faint" style={{ fontSize: 12, margin: 0 }}>
              A manager of the project or an administrator can change this.
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}
