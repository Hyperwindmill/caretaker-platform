import { Globe, Lock } from 'lucide-react';
import { useState } from 'react';
import { api, type Project } from '../api';
import { AccessDialog } from './AccessDialog';

/** Who sees the project, in its header. Managers and administrators change it, the others read it. */
export function ProjectAccessButton({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const { slug } = project;
  const hidden = project.visibility === 'private';
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)} title="Who sees this project">
        {hidden ? <Lock size={13} /> : <Globe size={13} />} {hidden ? 'Private' : 'Workspace'}
      </button>
      {open && (
        <AccessDialog
          title={`Who sees ${project.name}`}
          onClose={() => setOpen(false)}
          queryKey={['access', slug]}
          changes={[['project', slug], ['projects'], ['people']]}
          source={{
            load: () => api.projectAccess(slug),
            setVisibility: (visibility) => api.setVisibility(slug, visibility),
            grant: (who) => api.grantAccess(slug, who),
            revoke: (who) => api.revokeAccess(slug, who),
          }}
          roles={{ member: 'Member', manager: 'Manager' }}
          given="member"
          texts={{
            private: 'The people and groups below see the project and work on its tasks. Administrators always do.',
            workspace:
              'Everyone sees the project and works on its tasks. The people and groups below keep their access if it becomes private.',
            roles: 'Managers also edit the project and decide who sees it.',
            readOnly: 'A manager of the project or an administrator can change this.',
          }}
        />
      )}
    </>
  );
}
