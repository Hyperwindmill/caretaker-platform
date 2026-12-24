import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, type ProjectVisibility } from '../api';
import { slugify } from '../format';
import { Dialog } from './Dialog';

export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [visibility, setVisibility] = useState<ProjectVisibility>('workspace');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: () =>
      api.createProject({
        name,
        slug,
        description: description || undefined,
        repositoryUrl: repositoryUrl || undefined,
        visibility,
      }),
    onSuccess: (project) => {
      void qc.invalidateQueries({ queryKey: ['projects'] });
      onClose();
      navigate(`/projects/${project.slug}`);
    },
  });

  return (
    <Dialog
      title="New project"
      onClose={onClose}
      onSubmit={() => create.mutate()}
      submitLabel="Create project"
      busy={create.isPending}
      error={create.error?.message}
    >
      <div className="row-2">
        <label className="field">
          <span className="field__label">Name</span>
          <input
            className="input"
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!slugTouched) setSlug(slugify(e.target.value));
            }}
          />
        </label>
        <label className="field">
          <span className="field__label">Key</span>
          <input
            className="input mono"
            value={slug}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(e.target.value);
            }}
          />
          <span className="field__hint">Prefixes task ids ({slug || 'key'}-1). Cannot change later.</span>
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
        <span className="field__label">Who sees it</span>
        <select className="select" value={visibility} onChange={(e) => setVisibility(e.target.value as ProjectVisibility)}>
          <option value="workspace">Everyone in the workspace</option>
          <option value="private">Only who is given access</option>
        </select>
        <span className="field__hint">You manage the project's access, and can change this later.</span>
      </label>
    </Dialog>
  );
}
