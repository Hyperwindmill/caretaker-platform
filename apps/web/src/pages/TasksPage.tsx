import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, type TaskStatus } from '../api';
import { ExecutorBinding } from '../components/ExecutorBinding';
import { MilestoneChip, MilestoneStrip, NewMilestoneButton } from '../components/Milestones';
import { ProjectAccessButton } from '../components/ProjectAccess';
import { MatchLine, useSettled } from '../components/Search';
import { PriorityLabel, Progress, SourceState, SourceTag, StatusBadge } from '../components/bits';
import { searchLink } from '../search';
import { fullTime, relativeTime, STATUS_COLORS, STATUS_ORDER } from '../format';

/** The task list: all tasks of the workspace, or one project's at /projects/:slug (?milestone=<id> for one milestone's). */
export function TasksPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [statuses, setStatuses] = useState<TaskStatus[]>([]);
  const [text, setText] = useState('');
  const q = useSettled(text);
  const [archived, setArchived] = useState(false);
  const [source, setSource] = useState('');
  const [params, setParams] = useSearchParams();
  const milestone = (slug && params.get('milestone')) || undefined;

  const project = useQuery({
    queryKey: ['project', slug],
    queryFn: () => api.project(slug!),
    enabled: !!slug,
  });
  const tasks = useQuery({
    queryKey: ['tasks', { slug, statuses, q, archived, source, milestone }],
    queryFn: () => api.tasks({ project: slug, status: statuses, q, archived, source: source || undefined, milestone }),
    placeholderData: keepPreviousData,
  });

  const connectors = useQuery({ queryKey: ['connectors'], queryFn: api.connectors });
  const sources = connectors.data?.connectors.filter((c) => !slug || c.projectSlug === slug) ?? [];
  const milestones = useQuery({ queryKey: ['milestones', slug ?? null], queryFn: () => api.milestones(slug) });
  const milestoneOf = useMemo(() => new Map(milestones.data?.map((m) => [m.id, m])), [milestones.data]);

  const toggle = (s: TaskStatus) =>
    setStatuses((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  // Not found, or private and not for this person: the same answer.
  if (slug && project.error) return <div className="empty">{project.error.message}</div>;

  const newTask = slug ? `/tasks/new?${new URLSearchParams({ project: slug, ...(milestone ? { milestone } : {}) })}` : '/tasks/new';
  const title = slug ? (project.data?.name ?? slug) : 'All tasks';

  return (
    <>
      <header className="topbar">
        <div>
          {slug && (
            <div className="topbar__crumbs">
              <Link to="/projects">Projects</Link> /
            </div>
          )}
          <h1 className="topbar__title">{title}</h1>
        </div>
        <div className="topbar__actions">
          {project.data && <ProjectAccessButton key={project.data.id} project={project.data} />}
          {project.data && <ExecutorBinding project={project.data} />}
          <div className="search">
            <Search size={14} className="search__icon" />
            <input
              className="input"
              placeholder="Search in this list"
              maxLength={300}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <button className="btn btn--primary" onClick={() => navigate(newTask)}>
            <Plus size={14} /> New task
          </button>
        </div>
      </header>

      {slug && !!milestones.data?.length && (
        <MilestoneStrip
          key={slug}
          projectSlug={slug}
          milestones={milestones.data}
          selected={milestone}
          onSelect={(id) => setParams(id ? { milestone: id } : {}, { replace: true })}
        />
      )}

      <div className="filters">
        {STATUS_ORDER.map((s) => (
          <button
            key={s}
            className={`filter-chip ${statuses.includes(s) ? 'filter-chip--on' : ''}`}
            onClick={() => toggle(s)}
          >
            <span className="filter-chip__dot" style={{ background: STATUS_COLORS[s] }} />
            {s}
          </button>
        ))}
        <div className="filters__right">
          {q.trim() && <Link to={searchLink(q)}>Search everywhere</Link>}
          {(sources.length > 0 || source) && (
            <select className="select select--inline" aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">Any source</option>
              <option value="none">Created here</option>
              {sources.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {slug && milestones.data?.length === 0 && <NewMilestoneButton projectSlug={slug} />}
          <label className="checkbox-label">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
            Show archived
          </label>
        </div>
      </div>

      <div className="content">
        {tasks.error ? (
          <div className="empty">{tasks.error.message}</div>
        ) : tasks.data?.length === 0 ? (
          <div className="empty">
            <div className="empty__title">No tasks here yet</div>
            {statuses.length || q || source || milestone ? 'Nothing matches these filters.' : 'Create the first one with New task.'}
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 110 }}>Id</th>
                <th>Title</th>
                <th style={{ width: 100 }}>Status</th>
                <th style={{ width: 40 }} title="Priority">
                  P
                </th>
                <th style={{ width: 150 }}>Assignee</th>
                <th style={{ width: 150 }}>Milestone</th>
                <th style={{ width: 130 }}>Checklist</th>
                {!slug && <th style={{ width: 140 }}>Project</th>}
                <th style={{ width: 110 }}>Updated</th>
              </tr>
            </thead>
            <tbody>
              {tasks.data?.map((t) => (
                <tr
                  key={t.id}
                  className={t.archived ? 'row--archived' : undefined}
                  onClick={() => navigate(`/tasks/${t.key}`)}
                >
                  <td>
                    <span className="task-key">{t.key}</span>
                  </td>
                  <td>
                    <span className="table__title">{t.title}</span>{' '}
                    {t.labels.map((l) => (
                      <span key={l} className="label-chip">
                        {l}
                      </span>
                    ))}
                    {t.source && (
                      <div className="table__source">
                        <SourceTag type={t.source.type} name={t.source.name} />
                        <SourceState source={t.source} />
                      </div>
                    )}
                    {t.found && <MatchLine taskKey={t.key} match={t.found} />}
                  </td>
                  <td>
                    <StatusBadge status={t.status} />
                  </td>
                  <td>
                    <PriorityLabel priority={t.priority} iconOnly />
                  </td>
                  <td className={t.assigneeAgentName || t.assigneeUserName ? undefined : 'faint'}>
                    {[t.assigneeUserName, t.assigneeAgentName].filter(Boolean).join(' · ') || 'Unassigned'}
                  </td>
                  <td>
                    {t.milestoneId && milestoneOf.has(t.milestoneId) ? (
                      <MilestoneChip milestone={milestoneOf.get(t.milestoneId)!} />
                    ) : (
                      <span className="faint">{t.milestoneName ?? '—'}</span>
                    )}
                  </td>
                  <td>
                    <Progress items={t.checklist} />
                  </td>
                  {!slug && <td className="muted">{t.projectName}</td>}
                  <td className="muted" title={fullTime(t.updatedAt)}>
                    {relativeTime(t.updatedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
