import type { ConnectorKind, ConnectorType } from './types.js';
import { youtrack } from './youtrack.js';

/** Every kind of connector. What they return is the same, so nothing else knows which tracker it is. */
export const CONNECTORS: Record<ConnectorType, ConnectorKind> = { youtrack };
