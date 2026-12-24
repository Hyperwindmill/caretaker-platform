import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, type Priority } from '../api';
import { MilestoneField } from '../components/Milestones';
import { TaskTextFields } from '../components/TaskTextFields';
import { PRIORITY_LABELS, PRIORITY_ORDER } from '../format';

/**
 * /tasks/new (?project=<slug>&milestone=<id>): a task is written where it will be read, with
 * the task page's layout, editor and properties.
 */
export function NewTaskPage() {
  const [params] = useSearchParams();
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects });
  const agents = useQuery({ queryKey: ['agents'], queryFn: api.agents });
  const [projectSlug, setProjectSlug] = useState(params.get('project') ?? '');
  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [priority, setPriority] = useState<Priority>('none');
  const [agentId, setAgentId] = useState('');
  const [personId, setPersonId] = useState('');
  const [milestoneId, setMilestoneId] = useState(params.get('milestone'));
  const [labels, setLabels] = useState('');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const slug = projectSlug || projects.data?.[0]?.slug || '';
  const project = projects.data?.find((p) => p.slug === slug);
  const people = useQuery({
    queryKey: ['people', { project: slug }],
    queryFn: () => api.people({ project: slug }),
    enabled: !!slug,
  });
  const back = params.get('project') ? `/projects/${params.get('project')}` : '/tasks';

  const create = useMutation({
    mutationFn: () =>
      api.createTask(slug, {
        title: title.trim(),
        objective,
        priority,
        labels: labels.split(',').map((s) => s.trim()).filter(Boolean),
        assigneeAgentId: agentId || undefined,
        assigneeUserId: personId || undefined,
        milestoneId,
      }),
    onSuccess: (task) => {
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['milestones'] });
      navigate(`/tasks/${task.key}`, { replace: true });
    },
  });
  const ready = !!slug && !!title.trim() && !create.isPending;
  const submit = () => {
    if (ready) create.mutate();
  };

  return (
    <>
      <header className="topbar">
        <div className="topbar__crumbs">
          {project ? <Link to={`/projects/${project.slug}`}>{project.name}</Link> : <Link to="/tasks">Tasks</Link>} /{' '}
          New task
        </div>
        <div className="topbar__actions">
          <Link className="btn" to={back}>
            Cancel
          </Link>
          <button className="btn btn--primary" onClick={submit} disabled={!ready}>
            Create task
          </button>
        </div>
      </header>
      <div className="content">
        <div className="task-detail">
          <form
            className="task-detail__main"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {create.error && <div className="form-error">{create.error.message}</div>}
            {projects.data?.length === 0 && (
              <div className="notice-banner">
                A task belongs to a project: <Link to="/projects">create a project</Link> first.
              </div>
            )}
            <TaskTextFields
              title={title}
              objective={objective}
              onTitle={setTitle}
              onObjective={setObjective}
              onSubmit={submit}
              autoFocus="title"
            />
            <p className="faint" style={{ fontSize: 11, marginTop: -16 }}>
              Ctrl+Enter to create. The task starts as a draft: activate it from its page to hand it to the
              project's executor.
            </p>
          </form>

          <aside className="task-detail__side">
            <div className="props">
              <span className="props__key">Project</span>
              <span className="props__value">
                <select className="select select--inline" value={slug} onChange={(e) => {
                    setProjectSlug(e.target.value);
                    // Who was chosen may not see the other project.
                    setPersonId('');
                    setMilestoneId(null);
                  }}>
                  {projects.data?.map((p) => (
                    <option key={p.id} value={p.slug}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </span>

              <span className="props__key">Assignee</span>
              <span className="props__value">
                <select
                  className="select select--inline"
                  aria-label="Assignee"
                  value={personId}
                  onChange={(e) => setPersonId(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {people.data?.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </span>

              <span className="props__key">Agent</span>
              <span className="props__value">
                <select
                  className="select select--inline"
                  aria-label="Agent"
                  value={agentId}
                  onChange={(e) => setAgentId(e.target.value)}
                >
                  <option value="">{project?.defaultAgentId ? "The project's default" : 'No agent'}</option>
                  {agents.data?.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </span>

              <span className="props__key">Priority</span>
              <span className="props__value">
                <select
                  className="select select--inline"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as Priority)}
                >
                  {PRIORITY_ORDER.map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </select>
              </span>

              <span className="props__key">Milestone</span>
              <span className="props__value">
                <MilestoneField projectSlug={slug} value={milestoneId} onChange={setMilestoneId} />
              </span>

              <span className="props__key">Labels</span>
              <span className="props__value">
                <input
                  className="input"
                  value={labels}
                  placeholder="comma, separated"
                  onChange={(e) => setLabels(e.target.value)}
                />
              </span>

              <span className="props__key">Status</span>
              <span className="props__value faint">Draft</span>
            </div>
            {agents.data?.length === 0 && (
              <p className="faint" style={{ fontSize: 12, marginTop: 24, display: 'flex', gap: 6 }}>
                <Info size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                No agents yet: they are configured from the MCP server.
              </p>
            )}
          </aside>
        </div>
      </div>
    </>
  );
}
