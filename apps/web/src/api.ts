/** Client of the tracker's REST API. Shapes mirror apps/server's JSON. */

export type TaskStatus = 'draft' | 'planning' | 'active' | 'reviewing' | 'paused' | 'blocked' | 'done';
export type Priority = 'none' | 'low' | 'medium' | 'high' | 'urgent';

export interface User {
  userId: string;
  email: string;
  name: string;
  workspaceId: string;
  role: 'owner' | 'member' | 'viewer';
}

export interface Project {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  repositoryUrl: string | null;
  defaultBranch: string | null;
  planningEnabled: boolean;
  reviewEnabled: boolean;
  sddEnabled: boolean;
  /** The executors this project's tasks can go to, oldest first, each with its project id there. */
  executors: { executorId: string; executorProjectId: string }[];
  /** Where a task goes when it is activated without choosing: one of `executors`. */
  defaultExecutorId: string | null;
  /** The agent a new task gets when none is chosen. */
  defaultAgentId: string | null;
  nextTaskSeq: number;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChecklistItem {
  id: string;
  text: string;
  status: 'pending' | 'in_progress' | 'done' | 'skipped';
}

export interface Task {
  id: string;
  key: string;
  seq: number;
  title: string;
  objective: string;
  status: TaskStatus;
  priority: Priority;
  labels: string[];
  archived: boolean;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  checklist: ChecklistItem[];
  branch: string | null;
  pullRequestUrl: string | null;
  blockedReason: string | null;
  /** The executor the task was sent to; it stays there. */
  executorId: string | null;
  executorName: string | null;
  /** The project on that executor the task was created in. */
  executorProjectId: string | null;
  /** The task id on the executor, once it was started there. */
  executorTaskId: string | null;
  projectSlug: string;
  projectName: string;
  assigneeAgentName: string | null;
  assigneeUserName: string | null;
  reporterName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** How a task stands to a linked one; `required_by` is `depends_on` seen from the other side. */
export type TaskRelation = 'depends_on' | 'required_by' | 'relates_to';

export interface TaskLink {
  relation: TaskRelation;
  key: string;
  title: string;
  status: TaskStatus;
  archived: boolean;
}

export interface TaskMessage {
  id: string;
  n: number;
  // Protocol message types (@hyperwindmill/caretaker-protocol) plus the board's 'handoff'.
  type: 'chat' | 'heartbeat' | 'heartbeat_live' | 'system' | 'block' | 'tool_call' | 'yield' | 'review' | 'plan' | 'cycle' | 'handoff';
  authorKind: 'user' | 'agent' | 'executor' | 'system';
  authorLabel: string | null;
  content: string;
  /** `mentions`: the people called with @, and how the text calls them. */
  meta: Record<string, unknown> & { mentions?: Mention[] };
  /** The message of this task it answers. */
  quote: Quote | null;
  createdAt: string;
}

export interface Mention {
  userId: string;
  text: string;
}

export interface Quote {
  n: number;
  author: string;
  excerpt: string;
}

export interface Person {
  id: string;
  name: string;
}

export interface BlockedTask {
  key: string;
  title: string;
  projectName: string;
  reason: string | null;
  agentName: string | null;
  executorName: string | null;
  /** Whether it can be resumed: it lives on an executor. */
  onExecutor: boolean;
  since: string;
}

export interface InboxItem {
  id: string;
  kind: 'quote' | 'mention' | 'assigned' | 'comment' | 'done' | 'problem';
  read: boolean;
  createdAt: string;
  task: { key: string; title: string; status: TaskStatus };
  message: { n: number; author: string; excerpt: string; mentions: Mention[]; quote: Quote | null };
}

export interface Inbox {
  /** Blocked tasks plus unread items, whatever the filter. */
  count: number;
  blocked: BlockedTask[];
  items: InboxItem[];
}

export interface Agent {
  id: string;
  name: string;
  runner: string | null;
  model: string | null;
  defaultRole: string | null;
}

export interface ApiToken {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface Executor {
  id: string;
  name: string;
  prefix: string;
  kind: string;
  instanceName: string | null;
  version: string | null;
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  online: boolean;
  remoteProjects: { id: string; name: string }[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? res.statusText);
  return data as T;
}

export interface TaskQuery {
  status?: TaskStatus[];
  q?: string;
  archived?: boolean;
  agent?: string;
}

function query(params: TaskQuery): string {
  const s = new URLSearchParams();
  if (params.status?.length) s.set('status', params.status.join(','));
  if (params.q?.trim()) s.set('q', params.q.trim());
  if (params.archived) s.set('archived', 'true');
  if (params.agent) s.set('agent', params.agent);
  const str = s.toString();
  return str ? `?${str}` : '';
}

export const api = {
  me: () => request<{ user: User; publicUrl: string }>('GET', '/auth/me'),
  login: (email: string, password: string) => request<{ user: User }>('POST', '/auth/login', { email, password }),
  logout: () => request<{ ok: true; logoutUrl: string | null }>('POST', '/auth/logout'),

  projects: () => request<{ projects: Project[] }>('GET', '/projects').then((r) => r.projects),
  project: (slug: string) => request<{ project: Project }>('GET', `/projects/${slug}`).then((r) => r.project),
  createProject: (input: { slug: string; name: string; description?: string; repositoryUrl?: string }) =>
    request<{ project: Project }>('POST', '/projects', input).then((r) => r.project),

  tasks: (params: TaskQuery & { project?: string }) =>
    request<{ tasks: Task[] }>(
      'GET',
      params.project ? `/projects/${params.project}/tasks${query(params)}` : `/tasks${query(params)}`,
    ).then((r) => r.tasks),
  task: (key: string) => request<{ task: Task }>('GET', `/tasks/${key}`).then((r) => r.task),
  createTask: (
    project: string,
    input: {
      title: string;
      objective?: string;
      priority?: Priority;
      labels?: string[];
      assigneeAgentId?: string | null;
      assigneeUserId?: string | null;
    },
  ) => request<{ task: Task }>('POST', `/projects/${project}/tasks`, input).then((r) => r.task),
  updateTask: (key: string, patch: Partial<Pick<Task, 'title' | 'objective' | 'priority' | 'labels' | 'assigneeAgentId' | 'assigneeUserId' | 'archived'>>) =>
    request<{ task: Task }>('PATCH', `/tasks/${key}`, patch).then((r) => r.task),
  /** Without an executor, a task not sent yet goes to its project's default. */
  activate: (key: string, executorId?: string) =>
    request<{ task: Task }>('POST', `/tasks/${key}/activate`, executorId ? { executorId } : {}).then((r) => r.task),
  pause: (key: string) => request<{ task: Task }>('POST', `/tasks/${key}/pause`).then((r) => r.task),
  /** Only for a task that is not on an executor: there the executor owns the status. */
  setStatus: (key: string, status: TaskStatus) =>
    request<{ task: Task }>('PUT', `/tasks/${key}/status`, { status }).then((r) => r.task),
  /** Only for a task that is not on an executor. Items with an id keep it; the rest are added. */
  setChecklist: (key: string, checklist: { id?: string; text: string; status?: ChecklistItem['status'] }[]) =>
    request<{ task: Task }>('PUT', `/tasks/${key}/checklist`, { checklist }).then((r) => r.task),
  links: (key: string) => request<{ links: TaskLink[] }>('GET', `/tasks/${key}/links`).then((r) => r.links),
  linkTask: (key: string, relation: TaskRelation, other: string) =>
    request<{ links: TaskLink[] }>('POST', `/tasks/${key}/links`, { relation, key: other }).then((r) => r.links),
  unlinkTask: (key: string, other: string) =>
    request<{ links: TaskLink[] }>('DELETE', `/tasks/${key}/links/${other}`).then((r) => r.links),
  linkExecutor: (slug: string, executorId: string, executorProjectId: string) =>
    request<{ project: Project }>('PUT', `/projects/${slug}/executors/${executorId}`, { executorProjectId }).then(
      (r) => r.project,
    ),
  unlinkExecutor: (slug: string, executorId: string) =>
    request<{ project: Project }>('DELETE', `/projects/${slug}/executors/${executorId}`).then((r) => r.project),
  setDefaultExecutor: (slug: string, executorId: string | null) =>
    request<{ project: Project }>('PUT', `/projects/${slug}/default-executor`, { executorId }).then((r) => r.project),
  messages: (key: string) =>
    request<{ messages: TaskMessage[] }>('GET', `/tasks/${key}/messages?limit=500`).then((r) => r.messages),
  /** `quote` is the number of the message of the task it answers. */
  comment: (key: string, content: string, quote?: number) =>
    request<{ message: TaskMessage }>('POST', `/tasks/${key}/messages`, { content, quote }).then((r) => r.message),
  /** What the inbox has about a task was seen on the task's page. */
  readTask: (key: string) => request<{ ok: true }>('POST', `/tasks/${key}/read`),

  inbox: (includeRead: boolean) => request<Inbox>('GET', `/inbox${includeRead ? '?read=true' : ''}`),
  inboxCount: () => request<{ count: number }>('GET', '/inbox/count').then((r) => r.count),
  setInboxRead: (id: string, read: boolean) => request<{ ok: true }>('PUT', `/inbox/${id}`, { read }),
  readAllInbox: () => request<{ ok: true }>('POST', '/inbox/read-all'),
  people: () => request<{ people: Person[] }>('GET', '/people').then((r) => r.people),

  agents: () => request<{ agents: Agent[] }>('GET', '/agents').then((r) => r.agents),
  executors: () => request<{ executors: Executor[] }>('GET', '/executors').then((r) => r.executors),
  createExecutor: (name: string) =>
    request<{ executor: Executor; token: string; endpoint: string }>('POST', '/executors', { name }),
  revokeExecutor: (id: string) => request<{ executor: Executor }>('POST', `/executors/${id}/revoke`),

  tokens: () => request<{ tokens: ApiToken[] }>('GET', '/tokens').then((r) => r.tokens),
  createToken: (name: string) =>
    request<{ token: ApiToken; secret: string; mcpUrl: string }>('POST', '/tokens', { name }),
  revokeToken: (id: string) => request<{ token: ApiToken }>('POST', `/tokens/${id}/revoke`),
};
