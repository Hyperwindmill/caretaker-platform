import { useQuery } from '@tanstack/react-query';
import { Bookmark, Bot, FolderKanban, Inbox, KeyRound, ListTodo, Lock, LogOut, Monitor, Moon, Plug, Plus, Search, Server, SquareKanban, Sun, User as UserIcon, Users } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router';
import { api, type User } from '../api';
import { initials, ROLE_LABELS } from '../format';
import { givenTheme, savedTheme, setTheme, THEMES, type ThemeChoice } from '../theme';
import { BoardDialog } from './BoardDialog';
import { NewProjectDialog } from './NewProjectDialog';
import { SearchPalette } from './Search';

async function signOut() {
  const { logoutUrl } = await api.logout().catch(() => ({ logoutUrl: null as string | null }));
  window.location.href = logoutUrl ?? '/login';
}

const THEME_ICONS = { light: Sun, dark: Moon, auto: Monitor };
const THEME_LABELS = { light: 'light', dark: 'dark', auto: 'automatic, like your system' };

/** Goes through the themes, one per press. Not there when caretaker chose it for this frame. */
function ThemeButton() {
  const [choice, setChoice] = useState<ThemeChoice>(savedTheme);
  if (givenTheme()) return null;
  const next = THEMES[(THEMES.indexOf(choice) + 1) % THEMES.length];
  const Icon = THEME_ICONS[choice];
  const label = `Theme: ${THEME_LABELS[choice]}. Press for ${THEME_LABELS[next]}`;
  return (
    <button
      className="btn btn--ghost btn--icon"
      title={label}
      aria-label={label}
      onClick={() => {
        setTheme(next);
        setChoice(next);
      }}
    >
      <Icon size={15} />
    </button>
  );
}

export function Layout({ user, children }: { user: User; children: ReactNode }) {
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects });
  const boards = useQuery({ queryKey: ['boards'], queryFn: api.boards });
  // An administrator sees every board: here, only those meant for them.
  const ownBoards = boards.data?.filter((b) => b.shared) ?? [];
  const saved = useQuery({ queryKey: ['searches'], queryFn: api.savedSearches });
  const ownSearches = saved.data?.filter((s) => s.shared) ?? [];
  const waiting = useQuery({ queryKey: ['inbox', 'count'], queryFn: api.inboxCount, refetchInterval: 30_000 });
  const [creating, setCreating] = useState<'project' | 'board' | null>(null);

  const admin = user.role === 'admin';
  // Not only for administrators: a group's managers invite people to it.
  const groupsLink = (
    <NavLink to="/groups" className="nav-link">
      <Users size={16} /> Groups
    </NavLink>
  );

  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearching((cur) => !cur);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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

        <div className="sidebar__section">
          <button className="sidebar__search" onClick={() => setSearching(true)}>
            <Search size={14} /> Search <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
        </div>

        <nav className="sidebar__section">
          <NavLink to="/inbox" className="nav-link">
            <Inbox size={16} /> Inbox
            {!!waiting.data && <span className="nav-link__badge">{waiting.data}</span>}
          </NavLink>
          <NavLink to="/tasks" end className="nav-link">
            <ListTodo size={16} /> All tasks
          </NavLink>
          <NavLink to="/boards" end className="nav-link">
            <SquareKanban size={16} /> Boards
          </NavLink>
          <NavLink to="/projects" end className="nav-link">
            <FolderKanban size={16} /> Projects
          </NavLink>
        </nav>

        {ownBoards.length > 0 && (
          <div className="sidebar__section">
            <div className="sidebar__label">
              <span className="section-label">Boards</span>
              <button className="btn btn--ghost btn--icon" title="New board" onClick={() => setCreating('board')}>
                <Plus size={14} />
              </button>
            </div>
            {ownBoards.map((b) => (
              <NavLink key={b.id} to={`/boards/${b.id}`} className="nav-link">
                <span className="nav-link__dot" /> {b.name}
              </NavLink>
            ))}
          </div>
        )}

        {ownSearches.length > 0 && (
          <div className="sidebar__section">
            <div className="sidebar__label">
              <span className="section-label">Searches</span>
            </div>
            {ownSearches.map((s) => (
              <NavLink key={s.id} to={`/searches/${s.id}`} className="nav-link">
                <Bookmark size={12} className="faint" /> {s.name}
              </NavLink>
            ))}
          </div>
        )}

        <div className="sidebar__section">
          <div className="sidebar__label">
            <span className="section-label">Projects</span>
            <button className="btn btn--ghost btn--icon" title="New project" onClick={() => setCreating('project')}>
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
          {!admin && groupsLink}
          <NavLink to="/executors" className="nav-link">
            <Server size={16} /> Executors
          </NavLink>
          <NavLink to="/agents" className="nav-link">
            <Bot size={16} /> Agents
          </NavLink>
          <NavLink to="/tokens" className="nav-link">
            <KeyRound size={16} /> Access tokens
          </NavLink>
        </div>

        {admin && (
          <div className="sidebar__section">
            <div className="sidebar__label">
              <span className="section-label">Administration</span>
            </div>
            <NavLink to="/users" className="nav-link">
              <UserIcon size={16} /> Users
            </NavLink>
            {groupsLink}
            <NavLink to="/connectors" className="nav-link">
              <Plug size={16} /> Connectors
            </NavLink>
          </div>
        )}

        <div className="sidebar__footer">
          <span className="avatar">{initials(user.name)}</span>
          <div className="sidebar__user">
            <div className="sidebar__user-name">{user.name}</div>
            <div className="faint" style={{ fontSize: 11 }}>
              {ROLE_LABELS[user.role]}
            </div>
          </div>
          <ThemeButton />
          <button className="btn btn--ghost btn--icon" title="Sign out" onClick={signOut}>
            <LogOut size={15} />
          </button>
        </div>
      </aside>
      <main className="main">{children}</main>
      {searching && <SearchPalette onClose={() => setSearching(false)} />}
      {creating === 'project' && <NewProjectDialog onClose={() => setCreating(null)} />}
      {creating === 'board' && <BoardDialog onClose={() => setCreating(null)} />}
    </div>
  );
}
