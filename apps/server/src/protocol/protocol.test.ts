import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { createTestDb } from '../test/db.js';
import { CHECKLIST_STATUSES, MESSAGE_TYPES, PROTOCOL_VERSION, TASK_STATUSES, isBoardExecutor } from './index.js';

/** After a bump of @hyperwindmill/caretaker-protocol, these say which migration is missing. */
describe('protocol package vs database', () => {
  it('speaks protocol v1', () => {
    assert.equal(PROTOCOL_VERSION, 1);
    assert.ok(isBoardExecutor('0.47.0-tasks'));
    assert.ok(!isBoardExecutor('0.47.0'));
  });

  it('stores every task status and message type the protocol defines', async () => {
    const { db, close } = await createTestDb();
    try {
      const values = async (type: string) => {
        const r = await db.execute<{ v: string }>(
          sql`select unnest(enum_range(null::${sql.raw(type)}))::text as v`,
        );
        return new Set((r as unknown as { rows?: { v: string }[] }).rows?.map((x) => x.v) ?? (r as unknown as { v: string }[]).map((x) => x.v));
      };
      const statuses = await values('task_status');
      for (const s of TASK_STATUSES) assert.ok(statuses.has(s), `task_status lacks ${s}`);
      const types = await values('task_message_type');
      for (const t of MESSAGE_TYPES) assert.ok(types.has(t), `task_message_type lacks ${t}`);
      assert.deepEqual(CHECKLIST_STATUSES, ['pending', 'in_progress', 'done', 'skipped']);
    } finally {
      await close();
    }
  });
});
