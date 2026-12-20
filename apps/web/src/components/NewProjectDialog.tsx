import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api';
import { slugify } from '../format';
import { Dialog } from './Dialog';

export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: () =>
      api.createProject({
        name,
        slug,
        description: description || undefined,
        repositoryUrl: repositoryUrl || undefined,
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
    </Dialog>
  );
}
