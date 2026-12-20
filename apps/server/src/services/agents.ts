import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { agents, auditLog } from '../db/schema.js';
import type { Actor } from './projects.js';
import { badRequest, conflict, notFound } from './errors.js';

/**
 * An agent is who a task is assigned to. It runs on an executor with the
 * executor's keys: `executorAgent` names the agent there, and is what a task
 * started on the executor asks for. The rest describes it for people.
 * Agents are configured through MCP only.
 */
export type Agent = typeof agents.$inferSelect;

export const AGENT_ROLES = ['developer', 'planner', 'reviewer'] as const;

export interface AgentInput {
  name: string;
  runner?: string | null;
  model?: string | null;
  instructions?: string | null;
  defaultRole?: (typeof AGENT_ROLES)[number] | null;
  executorAgent?: string | null;
}
export type AgentPatch = Partial<AgentInput>;

const FIELDS = ['name', 'runner', 'model', 'instructions', 'defaultRole', 'executorAgent'] as const;

export async function listAgents(db: Db, workspaceId: string): Promise<Agent[]> {
  return db.select().from(agents).where(eq(agents.workspaceId, workspaceId)).orderBy(asc(agents.name));
}

/** By id or by name: people and models both name agents. */
export async function getAgent(db: Db, workspaceId: string, ref: string): Promise<Agent> {
  const all = await listAgents(db, workspaceId);
  const found = all.find((a) => a.id === ref) ?? all.find((a) => a.name.toLowerCase() === ref.toLowerCase());
  if (!found) throw notFound(`Agent ${ref}`);
  return found;
}

async function audit(db: Db, actor: Actor, action: string, id: string, before?: unknown, after?: unknown) {
  await db.insert(auditLog).values({
    workspaceId: actor.principal.workspaceId,
    actorKind: 'user',
    actorUserId: actor.principal.userId,
    client: actor.client,
    action,
    targetType: 'agent',
    targetId: id,
    before: before ?? null,
    after: after ?? null,
  });
}

async function assertNameFree(db: Db, workspaceId: string, name: string, except?: string) {
  const all = await listAgents(db, workspaceId);
  if (all.some((a) => a.id !== except && a.name.toLowerCase() === name.toLowerCase())) {
    throw conflict(`An agent named ${name} already exists`);
  }
}

export async function createAgent(db: Db, actor: Actor, input: AgentInput): Promise<Agent> {
  const name = input.name.trim();
  if (!name) throw badRequest('name is required');
  const workspaceId = actor.principal.workspaceId;
  await assertNameFree(db, workspaceId, name);
  const values = {
    name,
    runner: input.runner ?? null,
    model: input.model ?? null,
    instructions: input.instructions ?? null,
    defaultRole: input.defaultRole ?? null,
    executorAgent: input.executorAgent ?? null,
  };
  const [row] = await db
    .insert(agents)
    .values({ workspaceId, ...values })
    .returning();
  await audit(db, actor, 'agent.create', row.id, null, values);
  return row;
}

export async function updateAgent(db: Db, actor: Actor, ref: string, patch: AgentPatch): Promise<Agent> {
  const workspaceId = actor.principal.workspaceId;
  const current = await getAgent(db, workspaceId, ref);
  if (patch.name !== undefined) {
    if (!patch.name.trim()) throw badRequest('name cannot be blank');
    await assertNameFree(db, workspaceId, patch.name.trim(), current.id);
  }
  const changes: Record<string, unknown> = {};
  for (const k of FIELDS) {
    const v = k === 'name' ? patch.name?.trim() : patch[k];
    if (v !== undefined && v !== current[k]) changes[k] = v;
  }
  if (Object.keys(changes).length === 0) return current;
  const [row] = await db
    .update(agents)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(agents.id, current.id))
    .returning();
  const before = Object.fromEntries(Object.keys(changes).map((k) => [k, current[k as keyof Agent]]));
  await audit(db, actor, 'agent.update', current.id, before, changes);
  return row;
}

/** Tasks and projects that named the agent keep working, unassigned (the foreign keys set null). */
export async function deleteAgent(db: Db, actor: Actor, ref: string): Promise<Agent> {
  const current = await getAgent(db, actor.principal.workspaceId, ref);
  await db.delete(agents).where(eq(agents.id, current.id));
  await audit(db, actor, 'agent.delete', current.id, { name: current.name }, null);
  return current;
}
