/** Client of the tracker's REST API. Shapes mirror apps/server's JSON. */
import type { FilterOptions } from './search';

export type TaskStatus = 'draft' | 'planning' | 'active' | 'reviewing' | 'paused' | 'blocked' | 'done';
export type Priority = 'none' | 'low' | 'medium' | 'high' | 'urgent';

export interface User {
  userId: string;
  email: string;
  name: string;
  workspaceId: string;
  role: 'admin' | 'member' | 'viewer';
}

export type ProjectVisibility = 'workspace' | 'private';

/** An executor linked to a project. */
export interface ProjectExecutor {
  executorId: string;
  executorProjectId: string;
  name: string;
  online: boolean;
  revoked: boolean;
  /** Whether you manage it (you connected it, or administer the workspace): only then you start tasks there. */
  canManage: boolean;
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
  executors: ProjectExecutor[];
  /** Where a task goes when it is activated without choosing: one of `executors`. */
  defaultExecutorId: string | null;
  /** The agent a new task gets when none is chosen. */
  defaultAgentId: string | null;
  nextTaskSeq: number;
  archived: boolean;
  /** Private: only the people and groups given access see it, and the administrators. */
  visibility: ProjectVisibility;
  createdAt: string;
  updatedAt: string;
}

/** The key is not here: it never changes. */
export type ProjectPatch = Partial<Pick<Project, 'name' | 'description' | 'repositoryUrl' | 'defaultBranch' | 'archived'>>;

export interface ChecklistItem {
  id: string;
  text: string;
  status: 'pending' | 'in_progress' | 'done' | 'skipped';
}

/** A date a project works towards; its progress is counted from its tasks. */
export interface Milestone {
  id: string;
  projectId: string;
  projectSlug: string;
  name: string;
  description: string | null;
  /** YYYY-MM-DD, the same day for everyone. */
  dueDate: string;
  /** Closed, it takes no more tasks. */
  closedAt: string | null;
  done: number;
  /** An archived task counts only if it was done. */
  total: number;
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
  milestoneId: string | null;
  milestoneName: string | null;
  /** In a searched list: where it was found, or null when its title says so. */
  found?: SearchMatch | null;
  checklist: ChecklistItem[];
  branch: string | null;
  pullRequestUrl: string | null;
  blockedReason: string | null;
  /** The executor the task was sent to; it stays there. */
  executorId: string | null;
  executorName: string | null;
  /** Whether you manage that executor, and so can resume the task. */
  managesExecutor: boolean;
  /** The project on that executor the task was created in. */
  executorProjectId: string | null;
  /** The task id on the executor, once it was started there. */
  executorTaskId: string | null;
  projectSlug: string;
  projectName: string;
  assigneeAgentName: string | null;
  assigneeUserName: string | null;
  reporterName: string | null;
  /** Set on an external task: a connector brought it in. */
  source: TaskSource | null;
  /** External tasks only: ours, sent to the agent after the objective. */
  agentNotes: string;
  createdAt: string;
  updatedAt: string;
  /** Who did what `updatedAt` is about; null when unknown. */
  updatedBy: string | null;
}

export type ConnectorType = 'youtrack';

export interface TaskSource {
  /** Null once the connector was removed: then the task is ours to edit. */
  connectorId: string | null;
  type: ConnectorType;
  name: string;
  key: string;
  url: string;
  /** Its state there, for information. */
  state: string;
  reporter: string | null;
  closedAt: string | null;
  /** Since when it is not found there. */
  missingAt: string | null;
  checkedAt: string;
  /** What the executor still has, when title or text changed since it was sent. */
  outdated: { title: string; objective: string } | null;
}

/** What everyone sees of a connector. */
export interface ConnectorRef {
  id: string;
  type: ConnectorType;
  name: string;
  projectSlug: string;
  projectName: string;
}

/** What administrators see. The token never comes back. */
export interface Connector extends ConnectorRef {
  baseUrl: string;
  query: string;
  tasks: number;
  syncedAt: string | null;
  syncing: boolean;
  lastError: string | null;
}

export interface ConnectorInput {
  type: ConnectorType;
  name: string;
  projectSlug: string;
  baseUrl: string;
  query: string;
  token: string;
}

export interface SearchPreview {
  /** Null when the other side did not finish counting. */
  count: number | null;
  sample: { key: string; title: string }[];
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
  authorKind: 'user' | 'agent' | 'executor' | 'system' | 'external';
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

/** A person as the Users page shows them. */
export interface Member extends Person {
  /** Only administrators get it. */
  email: string | null;
  role: User['role'];
  active: boolean;
  lastLoginAt: string | null;
  joinedAt: string;
  groups: { id: string; name: string }[];
}

export interface Group {
  id: string;
  name: string;
  description: string | null;
  /** How many people are in it. */
  members: number;
  /** Whether the signed-in person decides who is in it. */
  canManage: boolean;
}

export type GroupRole = 'member' | 'manager';

/** A person in a group, and who invited them. */
export interface GroupMember extends Person {
  email: string | null;
  active: boolean;
  role: GroupRole;
  invitedBy: string | null;
  invitedAt: string;
}

/** A project, board or saved search shared with a group, among those the signed-in person sees. */
export interface GroupAccess {
  kind: 'project' | 'board' | 'search';
  id: string;
  name: string;
  role: ProjectRole | BoardRole;
  private: boolean;
}

/** A person found by a picker. */
export interface PersonOption extends Person {
  email: string | null;
  /** Two of their groups. */
  groups: string[];
  inGroup: boolean;
}

export type ProjectRole = 'member' | 'manager';

export interface AccessEntry<R extends string = ProjectRole> {
  kind: 'user' | 'group';
  id: string;
  name: string;
  role: R;
  active: boolean;
}

/** Who sees a project, a board or a saved search. */
export interface Access<R extends string> {
  visibility: ProjectVisibility;
  /** Whether the signed-in person may change it. */
  canManage: boolean;
  entries: AccessEntry<R>[];
}

export type ProjectAccess = Access<ProjectRole>;

export type BoardRole = 'viewer' | 'editor';
export type BoardAccess = Access<BoardRole>;

export interface SavedSearchInput {
  name: string;
  /** With its filters, as written in the box. */
  query: string;
  sort: 'relevance' | 'updated';
  includeArchived: boolean;
}

export interface SavedSearch extends SavedSearchInput {
  id: string;
  visibility: ProjectVisibility;
  createdBy: string | null;
  canEdit: boolean;
  /** False when only an administrator's role, or a board's backlog, shows it to them. */
  shared: boolean;
}

/** Statuses shown together; a card dropped in the column takes the first. */
export interface BoardColumn {
  name: string;
  statuses: TaskStatus[];
}

export interface Board {
  id: string;
  name: string;
  columns: BoardColumn[];
  allProjects: boolean;
  /** When not all: those the signed-in person sees. */
  projects: { slug: string; name: string }[];
  /** Only tasks with one of these; empty for all. */
  /** The saved search that fills its backlog. */
  backlog: { id: string; name: string; query: string } | null;
  labels: string[];
  visibility: ProjectVisibility;
  createdBy: string | null;
  /** Whether the signed-in person may change it, its sharing included. */
  canEdit: boolean;
  /** False when they see it only as an administrator. */
  shared: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BoardInput {
  name: string;
  columns: BoardColumn[];
  /** Slugs, or null for every project. */
  projects: string[] | null;
  labels: string[];
  backlogSearchId: string | null;
}

export interface BoardCards {
  /** Draft tasks its saved search finds, off the columns; `error` when that search no longer works. */
  backlog: { total: number; tasks: Task[]; error?: string } | null;
  /** `total` counts the tasks past those sent, too. */
  columns: (BoardColumn & { total: number; tasks: Task[] })[];
  /** Matching tasks in statuses that no column shows. */
  elsewhere: number;
}

export interface BlockedTask {
  key: string;
  title: string;
  projectName: string;
  reason: string | null;
  agentName: string | null;
  executorName: string | null;
  /** Whether you can resume it: it lives on an executor you manage. */
  canResume: boolean;
  since: string;
}

export interface InboxItem {
  id: string;
  kind: 'quote' | 'mention' | 'assigned' | 'comment' | 'done' | 'problem' | 'reopened';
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
  /** Who connected it; null when unknown. */
  createdByUserId: string | null;
  createdByName: string | null;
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

/** A query string without what is left out or empty. */
function params(where: Record<string, string | number | boolean | undefined>) {
  return new URLSearchParams(Object.entries(where).flatMap(([k, v]) => (v ? [[k, String(v)]] : [])));
}

/** A piece of text, highlighted or not. */
export interface Segment {
  text: string;
  match: boolean;
}

/** A place of a task where a search was found. */
export type SearchMatch = { text: Segment[] } & (
  | { where: 'objective' | 'checklist' | 'notes' | 'blocked' }
  | { where: 'message'; n: number; type: string; author: string | null }
);

export interface SearchResult {
  task: Task;
  title: Segment[];
  matches: SearchMatch[];
  /** Messages found, those not in `matches` too. */
  messages: number;
}

export const api = {
  me: () => request<{ user: User; publicUrl: string }>('GET', '/auth/me'),
  login: (email: string, password: string) => request<{ user: User }>('POST', '/auth/login', { email, password }),
  signInMethod: () => request<{ method: 'oidc' | 'local' }>('GET', '/auth/method'),
  logout: () => request<{ ok: true; logoutUrl: string | null }>('POST', '/auth/logout'),

  projects: () => request<{ projects: Project[] }>('GET', '/projects').then((r) => r.projects),
  /** Archived ones included. */
  allProjects: () => request<{ projects: Project[] }>('GET', '/projects?archived=true').then((r) => r.projects),
  project: (slug: string) => request<{ project: Project }>('GET', `/projects/${slug}`).then((r) => r.project),
  createProject: (input: { slug: string; name: string; description?: string; repositoryUrl?: string; visibility?: ProjectVisibility }) =>
    request<{ project: Project }>('POST', '/projects', input).then((r) => r.project),

  updateProject: (slug: string, patch: ProjectPatch) =>
    request<{ project: Project }>('PATCH', `/projects/${slug}`, patch).then((r) => r.project),

  projectAccess: (slug: string) =>
    request<{ access: ProjectAccess }>('GET', `/projects/${slug}/access`).then((r) => r.access),
  setVisibility: (slug: string, visibility: ProjectVisibility) =>
    request<{ access: ProjectAccess }>('PUT', `/projects/${slug}/visibility`, { visibility }).then((r) => r.access),
  grantAccess: (slug: string, who: Pick<AccessEntry, 'kind' | 'id' | 'role'>) =>
    request<{ access: ProjectAccess }>('PUT', `/projects/${slug}/access/${who.kind}/${who.id}`, { role: who.role }).then(
      (r) => r.access,
    ),
  revokeAccess: (slug: string, who: Pick<AccessEntry, 'kind' | 'id'>) =>
    request<{ access: ProjectAccess }>('DELETE', `/projects/${slug}/access/${who.kind}/${who.id}`).then((r) => r.access),

  /** Closed ones included, of one project or of all. */
  milestones: (project?: string) =>
    request<{ milestones: Milestone[] }>('GET', `${project ? `/projects/${project}` : ''}/milestones?closed=true`).then(
      (r) => r.milestones,
    ),
  createMilestone: (project: string, input: { name: string; dueDate: string; description?: string }) =>
    request<{ milestone: Milestone }>('POST', `/projects/${project}/milestones`, input).then((r) => r.milestone),
  updateMilestone: (id: string, patch: { name?: string; dueDate?: string; description?: string; closed?: boolean }) =>
    request<{ milestone: Milestone }>('PATCH', `/milestones/${id}`, patch).then((r) => r.milestone),
  deleteMilestone: (id: string) => request<{ ok: true }>('DELETE', `/milestones/${id}`),

  search: (params: { q: string; sort?: string; archived?: boolean; limit?: number; offset?: number }) =>
    request<{ total: number; results: SearchResult[] }>(
      'GET',
      `/search?${new URLSearchParams({
        q: params.q,
        ...(params.sort ? { sort: params.sort } : {}),
        ...(params.archived ? { archived: 'true' } : {}),
        limit: String(params.limit ?? 30),
        offset: String(params.offset ?? 0),
      })}`,
    ),
  searchFilters: () => request<{ filters: FilterOptions }>('GET', '/search/filters').then((r) => r.filters),
  /** `q` holds the filters too: see search.ts. */
  tasks: ({ project, q, archived }: { project?: string; q: string; archived: boolean }) =>
    request<{ tasks: Task[] }>(
      'GET',
      `${project ? `/projects/${project}` : ''}/tasks?${new URLSearchParams({ q, ...(archived ? { archived: 'true' } : {}) })}`,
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
      milestoneId?: string | null;
    },
  ) => request<{ task: Task }>('POST', `/projects/${project}/tasks`, input).then((r) => r.task),
  updateTask: (key: string, patch: Partial<Pick<Task, 'title' | 'objective' | 'priority' | 'labels' | 'assigneeAgentId' | 'assigneeUserId' | 'milestoneId' | 'archived' | 'agentNotes'>>) =>
    request<{ task: Task }>('PATCH', `/tasks/${key}`, patch).then((r) => r.task),
  /** Without an executor, a task not sent yet goes to its project's default. */
  activate: (key: string, executorId?: string) =>
    request<{ task: Task }>('POST', `/tasks/${key}/activate`, executorId ? { executorId } : {}).then((r) => r.task),
  /** Sends the executor the title and text that changed in the other tracker. */
  sendText: (key: string) => request<{ task: Task }>('POST', `/tasks/${key}/send-text`).then((r) => r.task),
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
  /** Active people; with a project or a task, only those who see it. */
  people: (where: { project?: string; task?: string } = {}) =>
    request<{ people: Person[] }>('GET', `/people?${new URLSearchParams(where)}`).then((r) => r.people),

  /** People to pick from; with a group, who is in it already is marked; with a project or a task, only who sees it. */
  findPeople: (where: { q?: string; group?: string; project?: string; task?: string }) =>
    request<{ people: PersonOption[] }>('GET', `/people/search?${params(where)}`).then((r) => r.people),
  members: (where: { q?: string; role?: string; status?: string; page?: number }) =>
    request<{ members: Member[]; total: number }>('GET', `/members?${params(where)}`),
  updateMember: (id: string, patch: { role?: 'admin' | 'member'; active?: boolean }) =>
    request<{ member: Member }>('PATCH', `/members/${id}`, patch).then((r) => r.member),
  groups: (where: { q?: string; mine?: boolean; page?: number } = {}) =>
    request<{ groups: Group[]; total: number }>('GET', `/groups?${params(where)}`),
  group: (id: string) => request<{ group: Group }>('GET', `/groups/${id}`).then((r) => r.group),
  groupAccess: (id: string) => request<{ access: GroupAccess[] }>('GET', `/groups/${id}/access`).then((r) => r.access),
  groupMembers: (id: string, where: { q?: string; page?: number }) =>
    request<{ members: GroupMember[]; total: number }>('GET', `/groups/${id}/members?${params(where)}`),
  createGroup: (input: { name: string; description?: string }) =>
    request<{ group: Group }>('POST', '/groups', input).then((r) => r.group),
  updateGroup: (id: string, patch: { name?: string; description?: string }) =>
    request<{ group: Group }>('PATCH', `/groups/${id}`, patch).then((r) => r.group),
  deleteGroup: (id: string) => request<{ ok: true }>('DELETE', `/groups/${id}`),
  inviteToGroup: (id: string, userIds: string[], role: GroupRole) =>
    request<{ invited: Person[] }>('POST', `/groups/${id}/invites`, { userIds, role }).then((r) => r.invited),
  setGroupRole: (id: string, userId: string, role: GroupRole) =>
    request<{ ok: true }>('PUT', `/groups/${id}/members/${userId}`, { role }),
  removeFromGroup: (id: string, userId: string) => request<{ ok: true }>('DELETE', `/groups/${id}/members/${userId}`),

  /** Administrators get whole connectors, the others what ConnectorRef says. */
  connectors: () => request<{ enabled: boolean; connectors: (ConnectorRef & Partial<Connector>)[] }>('GET', '/connectors'),
  connector: (id: string) => request<{ connector: Connector }>('GET', `/connectors/${id}`).then((r) => r.connector),
  createConnector: (input: ConnectorInput) =>
    request<{ connector: Connector }>('POST', '/connectors', input).then((r) => r.connector),
  updateConnector: (id: string, patch: Partial<Omit<ConnectorInput, 'type' | 'projectSlug'>>) =>
    request<{ connector: Connector }>('PATCH', `/connectors/${id}`, patch).then((r) => r.connector),
  deleteConnector: (id: string) => request<{ ok: true }>('DELETE', `/connectors/${id}`),
  syncConnector: (id: string) => request<{ ok: true }>('POST', `/connectors/${id}/sync`),
  /** Without a token it uses the saved connector's. */
  previewConnector: (input: Pick<ConnectorInput, 'type' | 'baseUrl' | 'query'> & { token?: string; connectorId?: string }) =>
    request<{ preview: SearchPreview }>('POST', '/connectors/preview', input).then((r) => r.preview),

  boards: () => request<{ boards: Board[] }>('GET', '/boards').then((r) => r.boards),
  board: (id: string) => request<{ board: Board }>('GET', `/boards/${id}`).then((r) => r.board),
  createBoard: (input: BoardInput) => request<{ board: Board }>('POST', '/boards', input).then((r) => r.board),
  updateBoard: (id: string, patch: Partial<BoardInput>) =>
    request<{ board: Board }>('PATCH', `/boards/${id}`, patch).then((r) => r.board),
  deleteBoard: (id: string) => request<{ ok: true }>('DELETE', `/boards/${id}`),
  boardCards: (id: string, q: string) =>
    request<BoardCards>('GET', `/boards/${id}/cards?${new URLSearchParams({ q })}`),
  boardAccess: (id: string) => request<{ access: BoardAccess }>('GET', `/boards/${id}/access`).then((r) => r.access),
  setBoardVisibility: (id: string, visibility: ProjectVisibility) =>
    request<{ access: BoardAccess }>('PUT', `/boards/${id}/visibility`, { visibility }).then((r) => r.access),
  shareBoard: (id: string, who: Pick<AccessEntry<BoardRole>, 'kind' | 'id' | 'role'>) =>
    request<{ access: BoardAccess }>('PUT', `/boards/${id}/access/${who.kind}/${who.id}`, { role: who.role }).then((r) => r.access),
  unshareBoard: (id: string, who: Pick<AccessEntry<BoardRole>, 'kind' | 'id'>) =>
    request<{ access: BoardAccess }>('DELETE', `/boards/${id}/access/${who.kind}/${who.id}`).then((r) => r.access),

  savedSearches: () => request<{ searches: SavedSearch[] }>('GET', '/searches').then((r) => r.searches),
  savedSearch: (id: string) => request<{ search: SavedSearch }>('GET', `/searches/${id}`).then((r) => r.search),
  createSavedSearch: (input: SavedSearchInput) => request<{ search: SavedSearch }>('POST', '/searches', input).then((r) => r.search),
  updateSavedSearch: (id: string, patch: Partial<SavedSearchInput>) =>
    request<{ search: SavedSearch }>('PATCH', `/searches/${id}`, patch).then((r) => r.search),
  deleteSavedSearch: (id: string) => request<{ ok: true }>('DELETE', `/searches/${id}`),
  savedSearchAccess: (id: string) => request<{ access: BoardAccess }>('GET', `/searches/${id}/access`).then((r) => r.access),
  setSavedSearchVisibility: (id: string, visibility: ProjectVisibility) =>
    request<{ access: BoardAccess }>('PUT', `/searches/${id}/visibility`, { visibility }).then((r) => r.access),
  shareSavedSearch: (id: string, who: Pick<AccessEntry<BoardRole>, 'kind' | 'id' | 'role'>) =>
    request<{ access: BoardAccess }>('PUT', `/searches/${id}/access/${who.kind}/${who.id}`, { role: who.role }).then((r) => r.access),
  unshareSavedSearch: (id: string, who: Pick<AccessEntry<BoardRole>, 'kind' | 'id'>) =>
    request<{ access: BoardAccess }>('DELETE', `/searches/${id}/access/${who.kind}/${who.id}`).then((r) => r.access),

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
