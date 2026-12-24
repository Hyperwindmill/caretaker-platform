import { useQuery } from '@tanstack/react-query';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { api, ApiError, type User } from './api';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { InboxPage } from './pages/InboxPage';
import { SavedSearchPage, SearchPage } from './pages/SearchPage';
import { TasksPage } from './pages/TasksPage';
import { TaskPage } from './pages/TaskPage';
import { NewTaskPage } from './pages/NewTaskPage';
import { BoardsPage } from './pages/BoardsPage';
import { BoardPage } from './pages/BoardPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ExecutorsPage } from './pages/ExecutorsPage';
import { TokensPage } from './pages/TokensPage';
import { AgentsPage } from './pages/AgentsPage';
import { UsersPage } from './pages/UsersPage';
import { ConnectorsPage } from './pages/ConnectorsPage';
import { ConnectorPage } from './pages/ConnectorPage';
import { GroupsPage } from './pages/GroupsPage';
import { GroupPage } from './pages/GroupPage';

export function App() {
  const location = useLocation();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me, retry: false });

  if (location.pathname === '/login') return <LoginPage />;
  if (me.isPending) return null;
  if (me.error) {
    if (me.error instanceof ApiError && me.error.status === 401) {
      const returnTo = location.pathname + location.search;
      return <Navigate to={`/login?returnTo=${encodeURIComponent(returnTo)}`} replace />;
    }
    return <div className="empty">The tracker is not reachable: {me.error.message}</div>;
  }

  return (
    <Layout user={me.data.user}>
      <Routes>
        <Route path="/" element={<Navigate to="/inbox" replace />} />
        <Route path="/inbox" element={<InboxPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/searches/:id" element={<SavedSearchPage />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/tasks/new" element={<NewTaskPage />} />
        <Route path="/tasks/:key" element={<TaskPage />} />
        <Route path="/boards" element={<BoardsPage />} />
        <Route path="/boards/:id" element={<BoardPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:slug" element={<TasksPage />} />
        <Route path="/groups" element={<GroupsPage user={me.data.user} />} />
        <Route path="/groups/:id" element={<GroupPage user={me.data.user} />} />
        <Route path="/executors" element={<ExecutorsPage publicUrl={me.data.publicUrl} user={me.data.user} />} />
        <Route path="/agents" element={<AgentsPage />} />
        <Route path="/tokens" element={<TokensPage />} />
        <Route element={<AdministratorsOnly user={me.data.user} />}>
          <Route path="/users" element={<UsersPage user={me.data.user} />} />
          <Route path="/connectors" element={<ConnectorsPage />} />
          <Route path="/connectors/new" element={<ConnectorPage />} />
          <Route path="/connectors/:id" element={<ConnectorPage />} />
        </Route>
        <Route path="*" element={<div className="empty">Page not found.</div>} />
      </Routes>
    </Layout>
  );
}

/** Says why a page is not there; what a person may do is decided by the server. */
function AdministratorsOnly({ user }: { user: User }) {
  if (user.role === 'admin') return <Outlet />;
  return (
    <div className="empty">
      <div className="empty__title">Administrators only</div>
      This page is part of the workspace's administration.
    </div>
  );
}
