/**
 * Caretaker orchestration protocol v1, local stand-in.
 *
 * The contract is owned by caretaker-cli (docs/orchestration-protocol.md),
 * which will publish it as an npm package. Until then this module is the
 * ONLY place in the tracker that spells out protocol shapes: everything else
 * imports from here. When the package lands, this file becomes a re-export
 * of it (`export * from '@hyperwindmill/caretaker-protocol'`) plus whatever
 * the tracker adds on top, and no other file should need to change.
 *
 * Keep it to types and plain data: no runtime behaviour that the package
 * would not also provide.
 */

export const PROTOCOL_VERSION = 1 as const;

/** Task lifecycle states, in caretaker's names. `archived` is a flag, not a state. */
export const TASK_STATUSES = [
  'draft',
  'planning',
  'active',
  'reviewing',
  'paused',
  'blocked',
  'done',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Checklist item statuses, as caretaker's task store uses them. */
export const CHECKLIST_STATUSES = ['pending', 'in_progress', 'done', 'skipped'] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];

export interface ChecklistItem {
  id: string;
  text: string;
  status: ChecklistStatus;
}

/** Message types of a task thread, as caretaker and the caretaker-tasks board write them. */
export const TASK_MESSAGE_TYPES = [
  'chat',
  'plan',
  'review',
  'handoff',
  'system',
  'cycle',
  'block',
] as const;
export type TaskMessageType = (typeof TASK_MESSAGE_TYPES)[number];

/** Outcome of one work cycle, as caretaker names it on a `cycle` message. */
export const CYCLE_OUTCOMES = [
  'running',
  'handoff',
  'completed',
  'blocked',
  'plan',
  'review-pass',
  'review-changes',
  'aborted',
  'failed',
] as const;
export type CycleOutcome = (typeof CYCLE_OUTCOMES)[number];

// --- Wire shapes (orchestrator side) -------------------------------------

/** `GET {endpoint}/health` response. */
export interface HealthResponse {
  ok: true;
  protocol: typeof PROTOCOL_VERSION;
  name: string;
}

/** `POST {endpoint}/register` request. Idempotent upsert keyed by instanceId. */
export interface RegisterRequest {
  protocol: typeof PROTOCOL_VERSION;
  instanceId: string;
  name: string;
  version: string;
}

export interface RegisterResponse {
  ok: true;
  name: string;
}

/** A REST envelope the orchestrator asks the executor to apply. */
export interface EnvelopeMessage {
  id: string;
  method: string;
  /** Pathname plus optional query, starting with a single `/`. */
  path: string;
  body?: unknown;
}

/** The executor's result for one envelope, delivered on a later poll. */
export interface EnvelopeResult {
  id: string;
  status: number;
  body: unknown;
}

/** `POST {endpoint}/poll` request. */
export interface PollRequest {
  instanceId: string;
  results?: EnvelopeResult[];
}

/** `POST {endpoint}/poll` response. */
export interface PollResponse {
  messages: EnvelopeMessage[];
}

/**
 * A `version` ending in `-tasks` is the caretaker-tasks board, which serves
 * the same routes over its own data but refuses per-task agents, gates and
 * budget (those belong to the project there).
 */
export function isBoardExecutor(version: string): boolean {
  return version.endsWith('-tasks');
}
