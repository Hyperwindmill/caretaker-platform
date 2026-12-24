import { useQuery } from '@tanstack/react-query';
import { FolderKanban, GitBranch, Lock, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { MilestoneSummary } from '../components/Milestones';
import { NewProjectDialog } from '../components/NewProjectDialog';

export function ProjectsPage() {
  const projects = useQuery({ queryKey: ['projects', 'all'], queryFn: api.allProjects });
  const milestones = useQuery({ queryKey: ['milestones', null], queryFn: () => api.milestones() });
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const archived = projects.data?.filter((p) => p.archived).length ?? 0;
  const shown = projects.data?.filter((p) => showArchived || !p.archived);
  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Projects</h1>
        <div className="topbar__actions">
          {archived > 0 && (
            <label className="checkbox-label">
              <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
              Show archived ({archived})
            </label>
          )}
          <button className="btn btn--primary" onClick={() => setCreating(true)}>
            <Plus size={14} /> New project
          </button>
        </div>
      </header>
      <div className="content content--padded">
        {projects.data?.length === 0 ? (
          <div className="empty">
            <div className="empty__title">No projects yet</div>
            A project groups tasks and tells executors which repository they work on.
          </div>
        ) : shown?.length === 0 ? (
          <div className="empty">
            <div className="empty__title">Every project is archived</div>
            Tick Show archived to find them.
          </div>
        ) : (
          <div className="cards">
            {shown?.map((p) => (
              <Link key={p.id} to={`/projects/${p.slug}`} className={`card ${p.archived ? 'row--archived' : ''}`}>
                <div className="card__title">
                  <FolderKanban size={16} color="var(--accent-cyan)" /> {p.name}
                  {p.visibility === 'private' && <Lock size={13} className="faint" aria-label="Private" />}
                  {p.archived && <span className="label-chip">Archived</span>}
                  <span className="task-key" style={{ marginLeft: 'auto' }}>
                    {p.slug}
                  </span>
                </div>
                {p.description && <p className="muted" style={{ margin: '6px 0' }}>{p.description}</p>}
                <div className="card__meta">
                  {p.nextTaskSeq - 1} tasks created
                  {p.repositoryUrl && (
                    <>
                      {' · '}
                      <GitBranch size={11} style={{ verticalAlign: -1 }} /> {p.repositoryUrl.replace(/^https?:\/\//, '')}
                    </>
                  )}
                </div>
                <MilestoneSummary milestones={milestones.data?.filter((m) => m.projectId === p.id && !m.closedAt) ?? []} />
              </Link>
            ))}
          </div>
        )}
      </div>
      {creating && <NewProjectDialog onClose={() => setCreating(false)} />}
    </>
  );
}
