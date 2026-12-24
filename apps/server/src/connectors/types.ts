import type { ConnectorConfig, connectorType } from '../db/schema.js';

export type ConnectorType = (typeof connectorType.enumValues)[number];

/** Something went wrong with the other side. The message is for the person who set the connector up. */
export class ConnectorError extends Error {}

export interface HttpRequest {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
}

export interface HttpResponse {
  status: number;
  body: string;
}

/** How connectors reach the network: guarded in connectors/http.ts, replaced in tests. */
export type Http = (request: HttpRequest) => Promise<HttpResponse>;

/** Enough of an issue to tell whether it changed since it was read. */
export interface ExternalRef {
  id: string;
  updatedAt: Date;
  commentsCount: number;
}

export interface ExternalComment {
  id: string;
  author: string;
  text: string;
  createdAt: Date;
}

/** An issue as every connector returns it, whatever the tracker. */
export interface ExternalIssue extends ExternalRef {
  key: string;
  url: string;
  title: string;
  /** Markdown. */
  text: string;
  state: string;
  reporter: string | null;
  createdAt: Date;
  closedAt: Date | null;
  /** Oldest first, without those only some people there may read. */
  comments: ExternalComment[];
}

export interface SearchPreview {
  /** Null when the other side has not finished counting. */
  count: number | null;
  sample: { key: string; title: string }[];
}

/** One connector, ready to read. */
export interface ConnectorClient {
  /** Tries the search: how many issues it finds, and the latest. */
  preview(): Promise<SearchPreview>;
  /** The issues the search finds, up to `limit`. */
  search(limit: number): Promise<ExternalRef[]>;
  /** One issue by its permanent id; null when it is not there or not visible. */
  look(id: string): Promise<ExternalRef | null>;
  read(id: string): Promise<ExternalIssue | null>;
}

export interface ConnectorKind {
  /** What people call the other tracker. */
  label: string;
  /** The address as it is stored; throws a ConnectorError when it cannot be one. */
  normalizeUrl(address: string): string;
  connect(http: Http, config: ConnectorConfig, token: string): ConnectorClient;
}
