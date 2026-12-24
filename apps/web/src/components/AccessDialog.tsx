import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api, type Access, type AccessEntry, type ProjectVisibility } from '../api';
import { Avatar, GroupAvatar } from './bits';
import { Dialog } from './Dialog';
import { personOption, Picker, type Option } from './Picker';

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
  const change = useMutation({
    mutationFn: (run: () => Promise<Access<R>>) => run(),
    onSuccess: (next) => {
      qc.setQueryData(queryKey, next);
      for (const queryKey of changes) void qc.invalidateQueries({ queryKey });
    },
  });

  const entries = access.data?.entries ?? [];
  const listed = new Set(entries.map((e) => `${e.kind}:${e.id}`));
  const hidden = access.data?.visibility === 'private';
  const find = async (q: string): Promise<Option[]> => {
    const [groups, people] = await Promise.all([api.groups({ q }), api.findPeople({ q })]);
    return [
      ...groups.groups
        .slice(0, 10)
        .map((g) => ({ kind: 'group' as const, id: g.id, name: g.name, detail: g.members === 1 ? '1 person' : `${g.members} people` })),
      ...people.map(personOption),
    ];
  };

  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={onClose}
      submitLabel="Done"
      noCancel
      wide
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
            <div className="list access__list">
              {entries.map((e) => (
                <div key={`${e.kind}:${e.id}`} className="list__row access__row">
                  {e.kind === 'group' ? <GroupAvatar /> : <Avatar name={e.name} />}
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
            <div className="field" style={{ marginBottom: 0 }}>
              <span className="field__label">Give access</span>
              <Picker
                label="Give access to a group or a person"
                placeholder="Find a group or a person"
                queryKey={['access']}
                find={find}
                taken={(o) => (listed.has(`${o.kind}:${o.id}`) ? 'has access' : null)}
                disabled={change.isPending}
                onPick={(o) => change.mutate(() => source.grant({ kind: o.kind as AccessEntry<R>['kind'], id: o.id, role: given }))}
              />
              <span className="field__hint">{texts.roles}</span>
            </div>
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
