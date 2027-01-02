/**
 * Database schema (Drizzle, Postgres).
 *
 * Multi-workspace from day one: every row that belongs to a team carries
 * workspace_id. The MVP interface uses a single workspace, the schema does not
 * assume it.
 *
 * Ownership rule of protocol v1: the tracker is the source of truth for a
 * task's title, objective, priority and assignment; the executor is the
 * source of truth for the cycle state (status), the checklist and the cycle
 * messages, which the tracker mirrors.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  TASK_MESSAGE_TYPES,
  TASK_STATUS_VALUES,
  type ChecklistItem,
  type TaskStatus,
} from '../protocol/index.js';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const taskStatus = pgEnum('task_status', TASK_STATUS_VALUES);
export const taskMessageType = pgEnum('task_message_type', TASK_MESSAGE_TYPES);
/** An admin manages people, groups and access, and sees every project. The tracker decides it, never a claim of the identity provider. */
export const memberRole = pgEnum('member_role', ['admin', 'member', 'viewer']);
export const actorKind = pgEnum('actor_kind', ['user', 'agent', 'executor', 'system', 'external']);
export const taskPriority = pgEnum('task_priority', ['none', 'low', 'medium', 'high', 'urgent']);
export const executorKind = pgEnum('executor_kind', ['caretaker', 'board', 'claude_project', 'other']);
export const taskLinkType = pgEnum('task_link_type', ['depends_on', 'relates_to']);
/** Why something is in a person's inbox. */
export const inboxKind = pgEnum('inbox_kind', ['quote', 'mention', 'assigned', 'comment', 'done', 'problem', 'reopened']);
/** Who sees a project: everyone in the workspace, or only who has access to it. */
export const projectVisibility = pgEnum('project_visibility', ['workspace', 'private']);
/** In a project or a group. A manager also decides who sees the project, or who is in the group. */
export const projectRole = pgEnum('project_role', ['member', 'manager']);
export const connectorType = pgEnum('connector_type', ['youtrack']);
/** What a board or a saved search is shared for: an editor also changes it and decides who sees it. */
export const boardRole = pgEnum('board_role', ['viewer', 'editor']);
export const searchSort = pgEnum('search_sort', ['relevance', 'updated']);
export const envelopeState = pgEnum('envelope_state', ['queued', 'offered', 'done']);

// --- Who and when -----------------------------------------------------------

/**
 * Who created a row and who changed it last, and when. Triggers write them
 * (drizzle/0028) from the scope of `inWorkspace`, whatever wrote the row:
 * services never do. A `null` kind is a row older than these columns whose
 * author nothing tells. What the tracker keeps for itself (last poll, next
 * number, …) is not a change: each table's trigger names those columns. Set
 * `updatedAt` by hand only to mark a change made elsewhere, as in a table
 * that has no such columns.
 */
const updatedStamps = () => ({
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedByKind: actorKind('updated_by_kind'),
  updatedByUserId: uuid('updated_by_user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
});
const stamps = () => ({
  createdAt: createdAt(),
  createdByKind: actorKind('created_by_kind'),
  createdByUserId: uuid('created_by_user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  ...updatedStamps(),
});

// --- Tenancy and people ---------------------------------------------------

export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  ...stamps(),
});

/**
 * People, as the OIDC provider knows them. The verified email, whatever its
 * case, is the key that ties a person to their user when the provider gives
 * them another subject or is replaced; issuer + subject finds them when the
 * email changes. Email and name are refreshed from the claims at every login.
 * The tracker stores no password.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    oidcIssuer: text('oidc_issuer').notNull(),
    oidcSubject: text('oidc_subject').notNull(),
    email: text('email'),
    /** The provider vouched for the email. One that is not verified ties nobody. */
    emailVerified: boolean('email_verified').notNull().default(false),
    name: text('name').notNull(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    ...stamps(),
  },
  (t) => [
    uniqueIndex('users_oidc_idx').on(t.oidcIssuer, t.oidcSubject),
    uniqueIndex('users_email_idx').on(sql`lower(${t.email})`).where(sql`${t.emailVerified}`),
  ],
);

export const members = pgTable(
  'members',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: memberRole('role').notNull().default('member'),
    /** Set: the person cannot sign in and their tokens do not work. Their name stays on what they did. */
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    ...stamps(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

/** People given access to projects together. Administrators create them; a group's managers decide who is in it. */
export const groups = pgTable(
  'groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    ...stamps(),
  },
  (t) => [uniqueIndex('groups_workspace_name_idx').on(t.workspaceId, sql`lower(${t.name})`)],
);

export const groupMembers = pgTable(
  'group_members',
  {
    workspaceId: uuid('workspace_id').notNull(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    role: projectRole('role').notNull().default('member'),
    /** Who invited them, on `createdAt`. */
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    ...stamps(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    foreignKey({
      name: 'group_members_member_fk',
      columns: [t.workspaceId, t.userId],
      foreignColumns: [members.workspaceId, members.userId],
    }).onDelete('cascade'),
    index('group_members_user_idx').on(t.userId),
  ],
);

/** Browser sessions. Only the SHA-256 of the cookie value is stored. */
export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  /** The provider's ID token, kept only as id_token_hint for RP-initiated logout. */
  idToken: text('id_token'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

/**
 * Personal tokens for MCP and API clients. A token acts as its user. Created
 * only from the web interface: no token can mint another token.
 */
export const apiTokens = pgTable('api_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  /** First characters of the clear token, to tell tokens apart in a list. */
  prefix: text('prefix').notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  ...stamps(),
});

// --- Executors and agents -------------------------------------------------

export interface RemoteProject {
  id: string;
  name: string;
}

/**
 * An executor is a program that polls the tracker and does the work: a
 * caretaker instance, the caretaker-tasks board, later a Claude Project.
 * One row per token. The instance fields fill in at the first /register.
 */
export const executors = pgTable(
  'executors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    /** Label set by the person who created the token. */
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    prefix: text('prefix').notNull(),
    kind: executorKind('kind').notNull().default('caretaker'),
    /** From /register: the executor's own UUID, its label and version. */
    instanceId: text('instance_id'),
    instanceName: text('instance_name'),
    version: text('version'),
    registeredAt: timestamp('registered_at', { withTimezone: true }),
    /** The executor's own projects, as its GET /api/projects last answered. */
    remoteProjects: jsonb('remote_projects').$type<RemoteProject[]>().notNull().default(sql`'[]'::jsonb`),
    /** Local access only: the ids of its projects that were given one here, once. Unlinked, they do not come back. */
    importedProjects: jsonb('imported_projects').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** When the tracker last queued its periodic reads for this executor. */
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    /** `createdByUserId` is who connected it: they and the administrators manage it. Null: only the administrators. */
    ...stamps(),
  },
  (t) => [index('executors_workspace_idx').on(t.workspaceId)],
);

/**
 * An agent a task can be assigned to. In protocol v1 the agent runs on the
 * executor: `executorAgent` is the name the executor knows it by.
 */
export const agents = pgTable(
  'agents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    runner: text('runner'),
    model: text('model'),
    instructions: text('instructions'),
    defaultRole: text('default_role'),
    executorAgent: text('executor_agent'),
    ...stamps(),
  },
  (t) => [uniqueIndex('agents_workspace_name_idx').on(t.workspaceId, t.name)],
);

// --- Projects and tasks ---------------------------------------------------

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    /** Immutable; prefixes task keys (`<slug>-<seq>`). */
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    repositoryUrl: text('repository_url'),
    defaultBranch: text('default_branch'),
    planningEnabled: boolean('planning_enabled').notNull().default(true),
    reviewEnabled: boolean('review_enabled').notNull().default(true),
    sddEnabled: boolean('sdd_enabled').notNull().default(false),
    maxRunSeconds: integer('max_run_seconds'),
    bootstrapCommands: jsonb('bootstrap_commands').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    teardownCommands: jsonb('teardown_commands').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** Where a task goes when it is activated without naming an executor: one of `project_executors`. */
    defaultExecutorId: uuid('default_executor_id').references(() => executors.id, { onDelete: 'set null' }),
    defaultAgentId: uuid('default_agent_id').references(() => agents.id, { onDelete: 'set null' }),
    /** High-water mark: task numbers are never reused, even after deletion. */
    nextTaskSeq: integer('next_task_seq').notNull().default(1),
    archived: boolean('archived').notNull().default(false),
    /** Enforced by the row-level security policies, on the project and all it holds. */
    visibility: projectVisibility('visibility').notNull().default('workspace'),
    ...stamps(),
  },
  (t) => [uniqueIndex('projects_workspace_slug_idx').on(t.workspaceId, t.slug)],
);

/**
 * Who sees a private project, and who manages the access to any project: a
 * person or a group per row. Administrators need no row.
 */
export const projectAccess = pgTable(
  'project_access',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id'),
    groupId: uuid('group_id').references(() => groups.id, { onDelete: 'cascade' }),
    role: projectRole('role').notNull().default('member'),
    ...stamps(),
  },
  (t) => [
    uniqueIndex('project_access_user_idx').on(t.projectId, t.userId),
    uniqueIndex('project_access_group_idx').on(t.projectId, t.groupId),
    foreignKey({
      name: 'project_access_workspace_fk',
      columns: [t.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'project_access_member_fk',
      columns: [t.workspaceId, t.userId],
      foreignColumns: [members.workspaceId, members.userId],
    }).onDelete('cascade'),
    check('project_access_one_subject', sql`num_nonnulls(${t.userId}, ${t.groupId}) = 1`),
  ],
);

/**
 * The executors that can work on a project, each with the project id it uses
 * there. A task picks one of them when it is activated (the project's
 * default unless named) and stays on it: in protocol v1 the task also lives
 * in that executor's store.
 */
export const projectExecutors = pgTable(
  'project_executors',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    executorId: uuid('executor_id')
      .notNull()
      .references(() => executors.id, { onDelete: 'cascade' }),
    executorProjectId: text('executor_project_id').notNull(),
    ...stamps(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.executorId] })],
);

/**
 * A date a project works towards. Its tasks point at it, and how far it is
 * comes from them: nothing about its progress is stored.
 */
export const milestones = pgTable(
  'milestones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    /** A calendar day (YYYY-MM-DD), the same for everyone whatever their time zone. */
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    /** Set: it is over, reached or given up. It takes no more tasks. */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    ...stamps(),
  },
  (t) => [uniqueIndex('milestones_project_name_idx').on(t.projectId, sql`lower(${t.name})`)],
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Human key, `<project slug>-<seq>`. Stored, never parsed. */
    key: text('key').notNull(),
    seq: integer('seq').notNull(),
    title: text('title').notNull(),
    objective: text('objective').notNull().default(''),
    /** On an external task: what our people tell the agent, sent after the objective. */
    agentNotes: text('agent_notes').notNull().default(''),
    status: taskStatus('status').notNull().default('draft'),
    priority: taskPriority('priority').notNull().default('none'),
    labels: text('labels').array().notNull().default(sql`'{}'::text[]`),
    archived: boolean('archived').notNull().default(false),
    assigneeAgentId: uuid('assignee_agent_id').references(() => agents.id, { onDelete: 'set null' }),
    /** The person who follows the task; the agent above does the work. */
    assigneeUserId: uuid('assignee_user_id').references(() => users.id, { onDelete: 'set null' }),
    reporterUserId: uuid('reporter_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** One of its project's milestones. */
    milestoneId: uuid('milestone_id').references(() => milestones.id, { onDelete: 'set null' }),
    checklist: jsonb('checklist').$type<ChecklistItem[]>().notNull().default(sql`'[]'::jsonb`),
    branch: text('branch'),
    pullRequestUrl: text('pull_request_url'),
    blockedReason: text('blocked_reason'),
    /** Mirror state: the task on its executor, and the last thread message read. */
    executorId: uuid('executor_id').references(() => executors.id, { onDelete: 'set null' }),
    executorTaskId: text('executor_task_id'),
    /** The project on the executor the task was sent to; fixed with `executorId` once sent. */
    executorProjectId: text('executor_project_id'),
    executorCursor: text('executor_cursor'),
    /** Next message number in this task's timeline. */
    nextMessageN: integer('next_message_n').notNull().default(1),
    ...stamps(),
  },
  (t) => [
    uniqueIndex('tasks_workspace_key_idx').on(t.workspaceId, t.key),
    uniqueIndex('tasks_project_seq_idx').on(t.projectId, t.seq),
    index('tasks_project_idx').on(t.projectId),
    index('tasks_milestone_idx').on(t.milestoneId),
    index('tasks_status_idx').on(t.workspaceId, t.status),
    index('tasks_executor_idx').on(t.executorId),
  ],
);

/**
 * The task timeline: human comments and everything mirrored from the
 * executor's thread. `n` grows by one per task and is the paging cursor.
 */
export const taskMessages = pgTable(
  'task_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    n: integer('n').notNull(),
    type: taskMessageType('type').notNull(),
    authorKind: actorKind('author_kind').notNull(),
    authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Free label for non-user authors, e.g. "developer · sonnet". */
    authorLabel: text('author_label'),
    content: text('content').notNull(),
    /** Type-specific fields: cycle role and outcome, review round, … */
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** Id of the message on the executor, when mirrored. Dedupes re-reads. */
    executorMessageId: text('executor_message_id'),
    /** Id of the comment in the external tracker, when a connector brought it in. */
    externalMessageId: text('external_message_id'),
    /** The message of the same task this comment answers. */
    quotedMessageId: uuid('quoted_message_id').references((): AnyPgColumn => taskMessages.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    ...updatedStamps(),
  },
  (t) => [
    uniqueIndex('task_messages_task_n_idx').on(t.taskId, t.n),
    uniqueIndex('task_messages_task_exec_idx').on(t.taskId, t.executorMessageId),
    uniqueIndex('task_messages_task_ext_idx').on(t.taskId, t.externalMessageId),
    index('task_messages_quoted_idx').on(t.quotedMessageId),
  ],
);

/**
 * Links between tasks of a workspace, across projects too. `depends_on`
 * reads from `taskId` to `linkedTaskId`; `relates_to` has no direction. Two
 * tasks have at most one link, whichever side it was added from. Links are
 * the tracker's own: they start or stop nothing and executors don't see them.
 */
export const taskLinks = pgTable(
  'task_links',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    linkedTaskId: uuid('linked_task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    type: taskLinkType('type').notNull(),
    ...stamps(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.linkedTaskId] }),
    uniqueIndex('task_links_pair_idx').on(
      sql`least(${t.taskId}, ${t.linkedTaskId})`,
      sql`greatest(${t.taskId}, ${t.linkedTaskId})`,
    ),
    index('task_links_linked_idx').on(t.linkedTaskId),
    check('task_links_not_self', sql`${t.taskId} <> ${t.linkedTaskId}`),
  ],
);

/**
 * What each person has to read: one row per person and timeline message.
 * Blocked tasks are not here: they are read live from `tasks`, so they stay
 * in the inbox until unblocked.
 */
export const inboxItems = pgTable(
  'inbox_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    messageId: uuid('message_id')
      .notNull()
      .references(() => taskMessages.id, { onDelete: 'cascade' }),
    kind: inboxKind('kind').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('inbox_items_user_message_idx').on(t.userId, t.messageId),
    index('inbox_items_user_idx').on(t.workspaceId, t.userId, t.createdAt),
    index('inbox_items_message_idx').on(t.messageId),
  ],
);

// --- Boards ----------------------------------------------------------------

/** One or more statuses shown together. A card dropped in the column takes the first. */
export interface BoardColumn {
  name: string;
  statuses: TaskStatus[];
}

/**
 * A kanban board: a view of tasks by status, that holds no tasks of its own.
 * Sharing it gives no access to projects: each person finds in it only the
 * tasks they see anyway.
 */
export const boards = pgTable(
  'boards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    columns: jsonb('columns').$type<BoardColumn[]>().notNull(),
    /** Every project the person looking sees; otherwise those in `board_projects`. */
    allProjects: boolean('all_projects').notNull().default(true),
    /** Only tasks with at least one of these labels; empty for all. */
    labels: text('labels').array().notNull().default(sql`'{}'::text[]`),
    /** Its draft tasks that this search finds wait in the backlog, off the columns. */
    backlogSearchId: uuid('backlog_search_id').references((): AnyPgColumn => savedSearches.id, { onDelete: 'set null' }),
    /** Private: only the people and groups in `board_access`, and the administrators. */
    visibility: projectVisibility('visibility').notNull().default('private'),
    ...stamps(),
  },
  (t) => [index('boards_workspace_idx').on(t.workspaceId)],
);

export const boardProjects = pgTable(
  'board_projects',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    boardId: uuid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.boardId, t.projectId] }), index('board_projects_project_idx').on(t.projectId)],
);

/** Who sees a private board, and who changes any board: a person or a group per row. */
export const boardAccess = pgTable(
  'board_access',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    boardId: uuid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    userId: uuid('user_id'),
    groupId: uuid('group_id').references(() => groups.id, { onDelete: 'cascade' }),
    role: boardRole('role').notNull().default('viewer'),
    ...stamps(),
  },
  (t) => [
    uniqueIndex('board_access_user_idx').on(t.boardId, t.userId),
    uniqueIndex('board_access_group_idx').on(t.boardId, t.groupId),
    foreignKey({
      name: 'board_access_member_fk',
      columns: [t.workspaceId, t.userId],
      foreignColumns: [members.workspaceId, members.userId],
    }).onDelete('cascade'),
    check('board_access_one_subject', sql`num_nonnulls(${t.userId}, ${t.groupId}) = 1`),
  ],
);

// --- Saved searches ---------------------------------------------------------

export const savedSearches = pgTable(
  'saved_searches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** As written, filters included: read again at each opening, for the person opening it. */
    query: text('query').notNull(),
    sort: searchSort('sort').notNull().default('relevance'),
    includeArchived: boolean('include_archived').notNull().default(false),
    /** Private: only the people and groups in `saved_search_access`, and the administrators. */
    visibility: projectVisibility('visibility').notNull().default('private'),
    ...stamps(),
  },
  (t) => [index('saved_searches_workspace_idx').on(t.workspaceId)],
);

export const savedSearchAccess = pgTable(
  'saved_search_access',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    searchId: uuid('search_id')
      .notNull()
      .references(() => savedSearches.id, { onDelete: 'cascade' }),
    userId: uuid('user_id'),
    groupId: uuid('group_id').references(() => groups.id, { onDelete: 'cascade' }),
    role: boardRole('role').notNull().default('viewer'),
    ...stamps(),
  },
  (t) => [
    uniqueIndex('saved_search_access_user_idx').on(t.searchId, t.userId),
    uniqueIndex('saved_search_access_group_idx').on(t.searchId, t.groupId),
    foreignKey({
      name: 'saved_search_access_member_fk',
      columns: [t.workspaceId, t.userId],
      foreignColumns: [members.workspaceId, members.userId],
    }).onDelete('cascade'),
    check('saved_search_access_one_subject', sql`num_nonnulls(${t.userId}, ${t.groupId}) = 1`),
  ],
);

// --- Connectors -------------------------------------------------------------

export interface ConnectorConfig {
  /** Where the external tracker is, without a trailing slash. */
  baseUrl: string;
  /** What to import, in the external tracker's own search syntax. */
  query: string;
}

/**
 * A connector reads the issues a search finds in another tracker and keeps
 * them as external tasks of one project. It only reads: nothing is written
 * to the other side. Its token is in `connector_secrets`.
 */
export const connectors = pgTable(
  'connectors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    /** Where its tasks go; fixed. */
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    type: connectorType('type').notNull(),
    /** Shown on the tag of its tasks. */
    name: text('name').notNull(),
    config: jsonb('config').$type<ConnectorConfig>().notNull(),
    /** Last time everything was read. */
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    nextSyncAt: timestamp('next_sync_at', { withTimezone: true }).notNull().defaultNow(),
    /** Held by the process that is reading, so that two never do it at once. */
    leasedUntil: timestamp('leased_until', { withTimezone: true }),
    failures: integer('failures').notNull().default(0),
    lastError: text('last_error'),
    ...stamps(),
  },
  (t) => [index('connectors_workspace_idx').on(t.workspaceId), index('connectors_next_sync_idx').on(t.nextSyncAt)],
);

/**
 * A connector's token, encrypted (auth/secret_box.ts). The role that serves
 * people can write it and never read it (drizzle/0019).
 */
export const connectorSecrets = pgTable('connector_secrets', {
  connectorId: uuid('connector_id')
    .primaryKey()
    .references(() => connectors.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  secret: text('secret').notNull(),
});

/** Where an external task comes from. The task keeps it when its connector is removed. */
export const taskSources = pgTable(
  'task_sources',
  {
    taskId: uuid('task_id')
      .primaryKey()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    connectorId: uuid('connector_id').references(() => connectors.id, { onDelete: 'set null' }),
    type: connectorType('type').notNull(),
    /** The connector's name when it was removed; until then the connector has it. */
    connectorName: text('connector_name').notNull(),
    /** The issue's permanent id there, and the one people read ("PAY-214"). */
    externalId: text('external_id').notNull(),
    externalKey: text('external_key').notNull(),
    url: text('url').notNull(),
    /** Its state there, for information. */
    state: text('state').notNull(),
    reporter: text('reporter'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** Since when it is not found there: deleted, or no longer visible to the token. */
    missingAt: timestamp('missing_at', { withTimezone: true }),
    /** What tells that it changed: read again when these differ. */
    externalUpdatedAt: timestamp('external_updated_at', { withTimezone: true }),
    commentsCount: integer('comments_count'),
    /** Last time it was looked at, and last time it was read whole. */
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
    /** Closed there while the executor was still creating the task: finish it as soon as it exists. */
    closeOnCreate: boolean('close_on_create').notNull().default(false),
    /** The title and text the executor has. Newer ones reach it only when a person sends them. */
    sent: jsonb('sent').$type<{ title: string; objective: string }>(),
  },
  (t) => [uniqueIndex('task_sources_external_idx').on(t.connectorId, t.externalId)],
);

// --- Custom fields --------------------------------------------------------

/**
 * Custom fields add to the primary task fields, never replace them: status,
 * priority, assignee and labels stay real columns. Definitions are
 * workspace-wide (projectId null) or per project. Values live in their own
 * table, one row per task and field, so a field can be added or dropped
 * without touching `tasks`, and filtered with an index.
 * Not exposed in the MVP: the tables exist so the schema needs no rework.
 */
export const customFieldType = pgEnum('custom_field_type', [
  'text',
  'number',
  'boolean',
  'date',
  'enum',
  'multi_enum',
  'user',
  'url',
]);

export interface CustomFieldOption {
  id: string;
  label: string;
  color?: string;
}

export const customFields = pgTable(
  'custom_fields',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    /** Stable machine key, used by the API and MCP. */
    key: text('key').notNull(),
    name: text('name').notNull(),
    type: customFieldType('type').notNull(),
    /** For enum and multi_enum: the allowed values. Option ids are stored in values, never labels. */
    options: jsonb('options').$type<CustomFieldOption[]>().notNull().default(sql`'[]'::jsonb`),
    required: boolean('required').notNull().default(false),
    position: integer('position').notNull().default(0),
    archived: boolean('archived').notNull().default(false),
    ...stamps(),
  },
  (t) => [
    uniqueIndex('custom_fields_scope_key_idx')
      .on(t.workspaceId, t.projectId, t.key)
      .where(sql`${t.projectId} is not null`),
    uniqueIndex('custom_fields_ws_key_idx')
      .on(t.workspaceId, t.key)
      .where(sql`${t.projectId} is null`),
  ],
);

/**
 * One value per task and field. `value` is JSON shaped by the field type:
 * string, number, boolean, ISO date string, option id, array of option ids,
 * user id, URL.
 */
export const taskCustomValues = pgTable(
  'task_custom_values',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    fieldId: uuid('field_id')
      .notNull()
      .references(() => customFields.id, { onDelete: 'cascade' }),
    value: jsonb('value').notNull(),
    ...stamps(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.fieldId] }),
    index('task_custom_values_field_idx').on(t.fieldId),
  ],
);

// --- Orchestration ledger -------------------------------------------------

/**
 * Envelopes the tracker sends to an executor (protocol v1). At-least-once:
 * a message is offered on every poll until its result arrives.
 */
export const envelopes = pgTable(
  'envelopes',
  {
    /** Also the protocol message id. */
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    executorId: uuid('executor_id')
      .notNull()
      .references(() => executors.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    /** Why it was sent, so the result can be routed: create-task, activate, read-messages, … */
    purpose: text('purpose').notNull(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    body: jsonb('body'),
    state: envelopeState('state').notNull().default('queued'),
    resultStatus: integer('result_status'),
    resultBody: jsonb('result_body'),
    offeredAt: timestamp('offered_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('envelopes_executor_state_idx').on(t.executorId, t.state)],
);

// --- Audit ------------------------------------------------------------------

/**
 * Every configuration change leaves a trace here, with who asked for it and
 * from which client (web, mcp:<client name>). Visible to admins.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    actorKind: actorKind('actor_kind').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    client: text('client').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_workspace_idx').on(t.workspaceId, t.createdAt)],
);
