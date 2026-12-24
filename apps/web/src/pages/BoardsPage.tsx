import { useQuery } from '@tanstack/react-query';
import { Globe, Lock, Plus, SquareKanban } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, type Board } from '../api';
import { BoardDialog } from '../components/BoardDialog';

export function BoardsPage() {
  const boards = useQuery({ queryKey: ['boards'], queryFn: api.boards });
  const [creating, setCreating] = useState(false);
  const own = boards.data?.filter((b) => b.shared) ?? [];
  const others = boards.data?.filter((b) => !b.shared) ?? [];
  return (
    <>
      <header className="topbar">
        <h1 className="topbar__title">Boards</h1>
        <div className="topbar__actions">
          <button className="btn btn--primary" onClick={() => setCreating(true)}>
            <Plus size={14} /> New board
          </button>
        </div>
      </header>
      <div className="content content--padded">
        {boards.error && <div className="form-error">{boards.error.message}</div>}
        {boards.data && own.length === 0 && (
          <div className="empty">
            <div className="empty__title">No boards yet</div>
            A board shows tasks in columns by status, from one project or several. Share it with people or groups.
          </div>
        )}
        <BoardCards boards={own} />
        {others.length > 0 && (
          <>
            <h2 className="section-label boards__others">Not shared with you, seen as an administrator</h2>
            <BoardCards boards={others} />
          </>
        )}
      </div>
      {creating && <BoardDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function BoardCards({ boards }: { boards: Board[] }) {
  return (
    <div className="cards">
      {boards.map((b) => (
        <Link key={b.id} to={`/boards/${b.id}`} className="card">
          <div className="card__title">
            <SquareKanban size={16} color="var(--accent-cyan)" /> {b.name}
            <span className="faint boards__who" title={b.visibility === 'private' ? 'Only who it is shared with' : 'Everyone in the workspace'}>
              {b.visibility === 'private' ? <Lock size={13} aria-label="Private" /> : <Globe size={13} aria-label="Workspace" />}
            </span>
          </div>
          <div className="card__meta">
            {b.allProjects ? 'All projects' : b.projects.map((p) => p.name).join(', ') || 'No project you see'}
            {b.labels.length > 0 && ` · ${b.labels.join(', ')}`}
            {b.createdBy && ` · by ${b.createdBy}`}
          </div>
        </Link>
      ))}
    </div>
  );
}
