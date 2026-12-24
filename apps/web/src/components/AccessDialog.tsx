import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Users, X } from 'lucide-react';
import { api, type Access, type AccessEntry, type ProjectVisibility } from '../api';
import { Avatar } from './bits';
import { Dialog } from './Dialog';

/** Who sees a project or a board: everyone, or the people and groups listed, each with a role. Saved as it changes. */
export function AccessDialog<R extends string>({
  title,
  onClose,
  queryKey,
  changes,
  source,
  roles,
  given,
  texts,
}: {
  title: string;
  onClose: () => void;
  queryKey: string[];
  /** What to read again after a change. */
  changes: string[][];
  source: {
    load: () => Promise<Access<R>>;
    setVisibility: (visibility: ProjectVisibility) => Promise<Access<R>>;
    grant: (who: Pick<AccessEntry<R>, 'kind' | 'id' | 'role'>) => Promise<Access<R>>;
    revoke: (who: Pick<AccessEntry<R>, 'kind' | 'id'>) => Promise<Access<R>>;
  };
  /** The roles and their names. */
  roles: Record<R, string>;
  /** The role someone added starts with. */
  given: R;
  texts: { private: string; workspace: string; roles: string; readOnly: string };
}) {
  const qc = useQueryClient();
  const access = useQuery({ queryKey, queryFn: source.load });
  const canManage = !!access.data?.canManage;
  const people = useQuery({ queryKey: ['people'], queryFn: () => api.people(), enabled: canManage });
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups, enabled: canManage });
  const change = useMutation({
    mutationFn: (run: () => Promise<Access<R>>) => run(),
    onSuccess: (next) => {
      qc.setQueryData(queryKey, next);
      for (const queryKey of changes) void qc.invalidateQueries({ queryKey });
    },
  });

  const entries = access.data?.entries ?? [];
  const listed = new Set(entries.map((e) => `${e.kind}:${e.id}`));
  const addableGroups = groups.data?.filter((g) => !listed.has(`group:${g.id}`)) ?? [];
  const addablePeople = people.data?.filter((p) => !listed.has(`user:${p.id}`)) ?? [];
  const hidden = access.data?.visibility === 'private';
  const add = (value: string) => {
    const [kind, id] = value.split(':') as ['user' | 'group', string];
    change.mutate(() => source.grant({ kind, id, role: given }));
  };

  return (
    <Dialog
      title={title}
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
                change.mutate(() => source.setVisibility(visibility));
              }}
            >
              <option value="workspace">Everyone in the workspace</option>
              <option value="private">Only who is given access</option>
            </select>
            <span className="field__hint">
              {hidden ? texts.private : texts.workspace}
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
                      const role = ev.target.value as R;
                      change.mutate(() => source.grant({ ...e, role }));
                    }}
                  >
                    {Object.entries<string>(roles).map(([role, label]) => (
                      <option key={role} value={role}>
                        {label}
                      </option>
                    ))}
                  </select>
                  {canManage && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--icon"
                      aria-label={`Remove ${e.name}`}
                      disabled={change.isPending}
                      onClick={() => change.mutate(() => source.revoke(e))}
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
              <span className="field__hint">{texts.roles}</span>
            </label>
          ) : (
            <p className="faint" style={{ fontSize: 12, margin: 0 }}>
              {texts.readOnly}
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}
