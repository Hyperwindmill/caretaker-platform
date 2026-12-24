import type { Db } from '../db/client.js';
import { auditLog } from '../db/schema.js';
import type { Actor } from './projects.js';

/** Records a configuration change made by a person, and from which client. */
export async function audit(
  db: Db,
  actor: Actor,
  action: string,
  target: { type: string; id: string },
  before: unknown = null,
  after: unknown = null,
) {
  await db.insert(auditLog).values({
    workspaceId: actor.principal.workspaceId,
    actorKind: 'user',
    actorUserId: actor.principal.userId,
    client: actor.client,
    action,
    targetType: target.type,
    targetId: target.id,
    before: before as never,
    after: after as never,
  });
}
