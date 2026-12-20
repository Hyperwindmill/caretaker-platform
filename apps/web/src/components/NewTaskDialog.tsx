import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, type Priority } from '../api';
import { PRIORITY_LABELS, PRIORITY_ORDER } from '../format';
import { Dialog } from './Dialog';

export function NewTaskDialog({ project, onClose }: { project?: string; onClose: () => void }) {
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects });
  const agents = useQuery({ queryKey: ['agents'], queryFn: api.agents });
  const [projectSlug, setProjectSlug] = useState(project ?? '');
  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [priority, setPriority] = useState<Priority>('none');
  const [agentId, setAgentId] = useState('');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const slug = projectSlug || projects.data?.[0]?.slug || '';

  const create = useMutation({
    mutationFn: () =>
      api.createTask(slug, { title, objective, priority, assigneeAgentId: agentId || undefined }),
    onSuccess: (task) => {
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      onClose();
      navigate(`/tasks/${task.key}`);
    },
  });

  return (
    <Dialog
      title="New task"
      onClose={onClose}
      onSubmit={() => create.mutate()}
      submitLabel="Create task"
      busy={create.isPending || !slug}
      error={create.error?.message ?? (projects.data?.length === 0 ? 'Create a project first.' : null)}
    >
      <label className="field">
        <span className="field__label">Title</span>
        <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span className="field__label">Objective</span>
        <textarea
          className="textarea"
          placeholder="What done looks like. Markdown is fine."
          value={objective}
          onChange={(e) => setObjective(e.target.value)}
        />
      </label>
      <div className="row-2">
        <label className="field">
          <span className="field__label">Project</span>
          <select className="select" value={slug} onChange={(e) => setProjectSlug(e.target.value)}>
            {projects.data?.map((p) => (
              <option key={p.id} value={p.slug}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">Priority</span>
          <select className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            {PRIORITY_ORDER.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        <span className="field__label">Assignee</span>
        <select className="select" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
          <option value="">Unassigned</option>
          {agents.data?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        {agents.data?.length === 0 && (
          <span className="field__hint">No agents yet: they are configured from the MCP server.</span>
        )}
      </label>
    </Dialog>
  );
}
