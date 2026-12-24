import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, FolderKanban, Lock, SquareKanban, X } from 'lucide-react';
import { useState } from 'react';
import { api, type Group, type GroupAccess, type GroupRole } from '../api';
import { GROUP_CHANGES } from '../pages/GroupsPage';
import { Dialog } from './Dialog';
import { personOption, Picker, type Option } from './Picker';

export const OPENS = {
  project: { icon: FolderKanban, label: 'Project', path: '/projects/' },
  board: { icon: SquareKanban, label: 'Board', path: '/boards/' },
  search: { icon: Bookmark, label: 'Saved search', path: '/searches/' },
} satisfies Record<GroupAccess['kind'], unknown>;

/** Invites people to a group. They are in it at once, so it says what they start to see. */
export function InviteDialog({ group, onClose }: { group: Group; onClose: () => void }) {
  const qc = useQueryClient();
  const [chosen, setChosen] = useState<Option[]>([]);
  const [role, setRole] = useState<GroupRole>('member');
  const access = useQuery({ queryKey: ['group', group.id, 'access'], queryFn: () => api.groupAccess(group.id) });
  const hidden = access.data?.filter((a) => a.private) ?? [];
  const invite = useMutation({
    mutationFn: () => api.inviteToGroup(group.id, chosen.map((p) => p.id), role),
    onSuccess: () => {
      for (const queryKey of GROUP_CHANGES) void qc.invalidateQueries({ queryKey });
      onClose();
    },
  });
  return (
    <Dialog
      title={`Invite to ${group.name}`}
      onClose={onClose}
      onSubmit={() => invite.mutate()}
      submitLabel={chosen.length > 1 ? `Invite ${chosen.length} people` : 'Invite'}
      busy={invite.isPending || chosen.length === 0}
      error={(invite.error ?? access.error)?.message}
      wide
    >
      <div className="field">
        <span className="field__label">People</span>
        {chosen.length > 0 && (
          <div className="invite__chosen">
            {chosen.map((p) => (
              <span key={p.id} className="label-chip invite__person">
                {p.name}
                <button
                  type="button"
                  aria-label={`Do not invite ${p.name}`}
                  onClick={() => setChosen((cur) => cur.filter((c) => c.id !== p.id))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        <Picker
          label="Find a person to invite"
          placeholder="Find a person"
          autoFocus
          queryKey={['group', group.id]}
          find={async (q) => (await api.findPeople({ q, group: group.id })).map(personOption)}
          taken={(p) => (p.inGroup ? 'in the group' : chosen.some((c) => c.id === p.id) ? 'chosen' : null)}
          onPick={(p) => setChosen((cur) => [...cur, p])}
        />
      </div>
      <label className="field">
        <span className="field__label">Role in the group</span>
        <select className="select" value={role} onChange={(e) => setRole(e.target.value as GroupRole)}>
          <option value="member">Member</option>
          <option value="manager">Manager</option>
        </select>
        <span className="field__hint">Managers also invite people, remove them and change their role.</span>
      </label>
      {access.data && (
        <div className="invite__opens">
          {hidden.length > 0 ? 'They join at once and start to see what is private to this group:' : 'They join at once. The group opens nothing private yet.'}
          {hidden.length > 0 && (
            <ul>
              {hidden.map((a) => (
                <li key={`${a.kind}:${a.id}`}>
                  <Lock size={12} aria-hidden="true" /> {a.name} <span className="faint">{OPENS[a.kind].label.toLowerCase()}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Dialog>
  );
}
