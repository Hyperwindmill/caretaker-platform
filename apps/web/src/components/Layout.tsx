import { useQuery } from '@tanstack/react-query';
import { Bot, FolderKanban, Inbox, KeyRound, ListTodo, Lock, LogOut, Plug, Plus, Server, User as UserIcon, Users } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { NavLink } from 'react-router';
import { api, type User } from '../api';
import { initials, ROLE_LABELS } from '../format';
import { NewProjectDialog } from './NewProjectDialog';

async function signOut() {
  const { logoutUrl } = await api.logout().catch(() => ({ logoutUrl: null as string | null }));
  window.location.href = logoutUrl ?? '/login';
}

export function Layout({ user, children }: { user: User; children: ReactNode }) {
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects });
  const waiting = useQuery({ queryKey: ['inbox', 'count'], queryFn: api.inboxCount, refetchInterval: 30_000 });
  const [creating, setCreating] = useState(false);

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar__brand">
          <img className="sidebar__logo" src="/logo.png" alt="" />
          <div>
            <div className="sidebar__brand-name">Caretaker</div>
            <div className="sidebar__brand-sub">Platform</div>
          </div>
        </div>

        <nav className="sidebar__section">
          <NavLink to="/inbox" className="nav-link">
            <Inbox size={16} /> Inbox
            {!!waiting.data && <span className="nav-link__badge">{waiting.data}</span>}
          </NavLink>
          <NavLink to="/tasks" end className="nav-link">
            <ListTodo size={16} /> All tasks
          </NavLink>
          <NavLink to="/projects" end className="nav-link">
            <FolderKanban size={16} /> Projects
          </NavLink>
        </nav>

        <div className="sidebar__section">
          <div className="sidebar__label">
            <span className="section-label">Projects</span>
            <button className="btn btn--ghost btn--icon" title="New project" onClick={() => setCreating(true)}>
              <Plus size={14} />
            </button>
          </div>
          {projects.data?.map((p) => (
            <NavLink key={p.id} to={`/projects/${p.slug}`} className="nav-link">
              <span className="nav-link__dot" /> {p.name}
              {p.visibility === 'private' && <Lock size={12} className="faint" style={{ marginLeft: 'auto' }} aria-label="Private" />}
            </NavLink>
          ))}
          {projects.data?.length === 0 && <div className="faint" style={{ padding: '4px 10px' }}>No projects yet</div>}
        </div>

        <div className="sidebar__section">
          <div className="sidebar__label">
            <span className="section-label">Workspace</span>
          </div>
          <NavLink to="/users" className="nav-link">
            <UserIcon size={16} /> Users
          </NavLink>
          <NavLink to="/groups" className="nav-link">
            <Users size={16} /> Groups
          </NavLink>
          <NavLink to="/executors" className="nav-link">
            <Server size={16} /> Executors
          </NavLink>
          <NavLink to="/connectors" className="nav-link">
            <Plug size={16} /> Connectors
          </NavLink>
          <NavLink to="/agents" className="nav-link">
            <Bot size={16} /> Agents
          </NavLink>
          <NavLink to="/tokens" className="nav-link">
            <KeyRound size={16} /> Access tokens
          </NavLink>
        </div>

        <div className="sidebar__footer">
          <span className="avatar">{initials(user.name)}</span>
          <div className="sidebar__user">
            <div className="sidebar__user-name">{user.name}</div>
            <div className="faint" style={{ fontSize: 11 }}>
              {ROLE_LABELS[user.role]}
            </div>
          </div>
          <button className="btn btn--ghost btn--icon" title="Sign out" onClick={signOut}>
            <LogOut size={15} />
          </button>
        </div>
      </aside>
      <main className="main">{children}</main>
      {creating && <NewProjectDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
