import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type Milestone, type TaskStatus } from '../api';
import { ExecutorBinding } from '../components/ExecutorBinding';
import { EditProjectButton } from '../components/EditProject';
import { MilestoneChip, MilestoneStrip, NewMilestoneButton } from '../components/Milestones';
import { ProjectAccessButton } from '../components/ProjectAccess';
import { FilterSelect, MatchLine, SearchBox, useAddressSearch } from '../components/Search';
import { PriorityLabel, Progress, SourceState, SourceTag, StatusBadge } from '../components/bits';
import { filterName, filterValues, fold, searchLink, withFilter } from '../search';
import { fullTime, relativeTime, STATUS_COLORS, STATUS_ORDER } from '../format';

/** The task list: all tasks of the workspace, or one project's at /projects/:slug. ?q= holds the search, with its filters. */
export function TasksPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { q, setQ, get, set } = useAddressSearch();
  const archived = get('archived') === 'true';

  const project = useQuery({
    queryKey: ['project', slug],
    queryFn: () => api.project(slug!),
    enabled: !!slug,
  });
  const tasks = useQuery({
    queryKey: ['tasks', { slug, q, archived }],
    queryFn: () => api.tasks({ project: slug, q, archived }),
    placeholderData: keepPreviousData,
  });

  const connectors = useQuery({ queryKey: ['connectors'], queryFn: api.connectors });
  const sources = connectors.data?.connectors.filter((c) => !slug || c.projectSlug === slug) ?? [];
  const milestones = useQuery({ queryKey: ['milestones', slug ?? null], queryFn: () => api.milestones(slug) });
  const milestoneOf = useMemo(() => new Map(milestones.data?.map((m) => [m.id, m])), [milestones.data]);

  // The menus write the search's own filters: what they show is what is written there.
  const statuses = filterValues(q, 'status').map((s) => s.toLowerCase());
  const toggle = (s: TaskStatus) =>
    setQ(withFilter(q, 'status', statuses.includes(s) ? statuses.filter((x) => x !== s) : [...statuses, s]));
  const inMilestone = filterValues(q, 'milestone');
  const milestone = inMilestone.length === 1 ? milestones.data?.find((m) => fold(m.name) === fold(inMilestone[0]!)) : undefined;
  const selectMilestone = (m: Milestone | undefined) => setQ(withFilter(q, 'milestone', m ? [filterName('milestone', m.name)] : []));
  // Renamed while it is selected: the search follows the name.
  const [last, setLast] = useState<Milestone>();
  useEffect(() => {
    if (milestone) return setLast(milestone);
    const renamed = last && inMilestone[0] && fold(last.name) === fold(inMilestone[0]) && milestones.data?.find((m) => m.id === last.id);
    if (renamed) selectMilestone(renamed);
  }, [milestones.data, milestone]);

  // Not found, or private and not for this person: the same answer.
  if (slug && project.error) return <div className="empty">{project.error.message}</div>;

  const newTask = slug ? `/tasks/new?${new URLSearchParams({ project: slug, ...(milestone ? { milestone: milestone.id } : {}) })}` : '/tasks/new';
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
          <h1 className="topbar__title">
            {title}
            {project.data?.archived && <span className="label-chip topbar__chip">Archived</span>}
          </h1>
        </div>
        <div className="topbar__actions">
          {project.data && <EditProjectButton key={`edit-${project.data.id}`} project={project.data} />}
          {project.data && <ProjectAccessButton key={project.data.id} project={project.data} />}
          {project.data && <ExecutorBinding project={project.data} />}
          <SearchBox key={slug ?? ''} q={q} onSearch={setQ} label="Search in this list" placeholder="Search in this list" />
          <button
            className="btn btn--primary"
            disabled={project.data?.archived}
            title={project.data?.archived ? 'An archived project takes no new tasks' : undefined}
            onClick={() => navigate(newTask)}
          >
            <Plus size={14} /> New task
          </button>
        </div>
      </header>

      {slug && !!milestones.data?.length && (
        <MilestoneStrip
          key={slug}
          projectSlug={slug}
          archived={project.data?.archived}
          milestones={milestones.data}
          selected={milestone?.id}
          onSelect={(id) => selectMilestone(milestones.data.find((m) => m.id === id))}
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
          {q && <Link to={searchLink(q)}>Search everywhere</Link>}
          {(sources.length > 0 || filterValues(q, 'source').length > 0) && (
            <FilterSelect
              q={q}
              onChange={setQ}
              field="source"
              label="Source"
              any="Any source"
              options={[{ value: 'none', label: 'Created here' }, ...sources.map((c) => ({ value: filterName('source', c.name), label: c.name }))]}
            />
          )}
          {slug && milestones.data?.length === 0 && !project.data?.archived && <NewMilestoneButton projectSlug={slug} />}
          <label className="checkbox-label">
            <input type="checkbox" checked={archived} onChange={(e) => set('archived', e.target.checked ? 'true' : '')} />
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
            {q ? 'Nothing matches these filters.' : 'Create the first one with New task.'}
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
