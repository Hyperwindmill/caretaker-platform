/**
 * The caretaker orchestration protocol, as the tracker uses it.
 *
 * The contract is owned by caretaker-cli and published as
 * @hyperwindmill/caretaker-protocol (pinned in package.json). This module
 * re-exports it and adds only what is the tracker's own; the rest of the
 * server imports protocol shapes from here, never from the package directly,
 * so a version bump is reviewed in one place.
 */
import {
  CHECKLIST_STATUSES,
  MESSAGE_TYPES,
  TASK_STATUSES,
  type ChecklistStatus,
  type MessageType,
  type TaskStatus,
} from '@hyperwindmill/caretaker-protocol';

export * from '@hyperwindmill/caretaker-protocol';

/**
 * Message types the tracker stores on a task timeline: every type the
 * protocol defines, plus `handoff`, which the caretaker-tasks board writes
 * for its cycle notes.
 */
export type TaskMessageType = MessageType | 'handoff';
export const TASK_MESSAGE_TYPES = [...MESSAGE_TYPES, 'handoff'] as unknown as [TaskMessageType, ...TaskMessageType[]];

/** The statuses as a non-empty tuple, the shape Postgres enums are declared with. */
export const TASK_STATUS_VALUES = TASK_STATUSES as [TaskStatus, ...TaskStatus[]];
export const CHECKLIST_STATUS_VALUES = CHECKLIST_STATUSES as [ChecklistStatus, ...ChecklistStatus[]];

export interface ChecklistItem {
  id: string;
  text: string;
  status: ChecklistStatus;
}

/**
 * A `version` ending in `-tasks` is the caretaker-tasks board, which serves
 * the same routes over its own data but refuses per-task agents, gates and
 * budget (those belong to the project there).
 */
export function isBoardExecutor(version: string): boolean {
  return version.endsWith('-tasks');
}

/** An executor's project id, as it goes in the routes the tracker asks for. */
export const REMOTE_PROJECT_RE = /^[a-z0-9][a-z0-9-]*$/;
