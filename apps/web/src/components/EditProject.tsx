import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { api, type Project, type ProjectPatch } from '../api';
import { Dialog } from './Dialog';

/** Edits the project, from its header. Only who may do it, its managers and the administrators, sees the button. */
export function EditProjectButton({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const access = useQuery({ queryKey: ['access', project.slug], queryFn: () => api.projectAccess(project.slug) });
  if (!access.data?.canManage) return null;
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)} title="Edit this project">
        <Pencil size={13} /> Edit
      </button>
      {open && <EditProjectDialog project={project} onClose={() => setOpen(false)} />}
    </>
  );
}

function EditProjectDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  // What was there when the dialog opened: only what is changed here is sent.
  const [before] = useState(project);
  const [name, setName] = useState(before.name);
  const [description, setDescription] = useState(before.description ?? '');
  const [repositoryUrl, setRepositoryUrl] = useState(before.repositoryUrl ?? '');
  const [defaultBranch, setDefaultBranch] = useState(before.defaultBranch ?? '');
  const [archived, setArchived] = useState(before.archived);
  const qc = useQueryClient();

  const patch: ProjectPatch = {};
  if (name.trim() !== before.name) patch.name = name.trim();
  if (description.trim() !== (before.description ?? '')) patch.description = description.trim() || null;
  if (repositoryUrl.trim() !== (before.repositoryUrl ?? '')) patch.repositoryUrl = repositoryUrl.trim() || null;
  if (defaultBranch.trim() !== (before.defaultBranch ?? '')) patch.defaultBranch = defaultBranch.trim() || null;
  if (archived !== before.archived) patch.archived = archived;

  const save = useMutation({
    mutationFn: () => api.updateProject(project.slug, patch),
    onSuccess: (next) => {
      qc.setQueryData(['project', project.slug], next);
      // Its name and whether it is archived show wherever its tasks do.
      for (const key of ['projects', 'tasks', 'task', 'milestones', 'boards', 'board', 'cards', 'search', 'searches', 'connectors']) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      onClose();
    },
  });

  return (
    <Dialog
      title="Edit project"
      onClose={onClose}
      onSubmit={() => (Object.keys(patch).length ? save.mutate() : onClose())}
      submitLabel="Save"
      busy={save.isPending || !name.trim()}
      error={save.error?.message}
    >
      <div className="row-2">
        <label className="field">
          <span className="field__label">Name</span>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span className="field__label">Key</span>
          <input className="input mono" value={project.slug} disabled />
          <span className="field__hint">Prefixes task ids, so it cannot change.</span>
        </label>
      </div>
      <label className="field">
        <span className="field__label">Description</span>
        <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="field">
        <span className="field__label">Repository URL</span>
        <input
          className="input"
          placeholder="https://github.com/acme/api"
          value={repositoryUrl}
          onChange={(e) => setRepositoryUrl(e.target.value)}
        />
      </label>
      <label className="field">
        <span className="field__label">Default branch</span>
        <input className="input mono" placeholder="main" value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} />
      </label>
      <div className="field" style={{ marginBottom: 0 }}>
        <label className="checkbox-label">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
          Archived
        </label>
        <span className="field__hint">
          An archived project and its tasks leave the menus, lists and boards. It takes no new tasks and its connectors
          stop reading. Nothing is deleted, and it can be brought back from Projects.
        </span>
      </div>
    </Dialog>
  );
}
