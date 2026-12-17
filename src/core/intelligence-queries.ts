/**
 * Read-only Dripsender Intelligence & telemetry queries.
 * Every query checks `db.hasTable(...)` first so the MCP server degrades cleanly
 * against older portal DB snapshots that have not run the telemetry migrations yet.
 */

import { SqlDatabase } from "./db.ts";
import { stripPii } from "./pii.ts";
import { convertEpochs, parseDateRange } from "./time.ts";
import { fetchInstanceHealth } from "./wa-server-api.ts";

type Row = Record<string, unknown>;

export async function getInstanceHealth(
  db: SqlDatabase,
  whatsappId: string,
  days = 7
): Promise<Record<string, unknown>> {
  if (!db.hasTable("whatsapps")) {
    return { error: "whatsapps table not found" };
  }
  const wa = db.queryOne<Row>(
    "SELECT id, name, phone, status, user_id, server_id, server_name, connect_url, server_url FROM whatsapps WHERE id = ?",
    whatsappId
  );
  if (!wa) return { error: "whatsapp device not found" };

  const baseUrl = String(wa.connect_url || wa.server_url || "").trim();
  if (!baseUrl) {
    return { whatsapp_id: whatsappId, status: wa.status, reachable: false, error: "device has no connect_url" };
  }

  const health = await fetchInstanceHealth(baseUrl, whatsappId, { days });
  if (!health) {
    return {
      whatsapp_id: whatsappId,
      name: wa.name,
      status: wa.status,
      server_name: wa.server_name,
      reachable: false,
      error: "instance unreachable or /api/stats/health not deployed yet",
    };
  }

  return {
    whatsapp_id: whatsappId,
    user_id: wa.user_id,
    name: wa.name,
    status: wa.status,
    server_name: wa.server_name,
    reachable: true,
    health,
  };
}

export function listWeeklySnapshots(
  db: SqlDatabase,
  opts: {
    weekStart?: string | null;
    userId?: string | null;
    riskSegment?: string | null;
    maxHealthScore?: number | null;
    maxDaysToExpiry?: number | null;
    limit?: number;
    offset?: number;
  } = {}
): Record<string, unknown> {
  if (!db.hasTable("weekly_user_snapshots")) {
    return { available: false, rows: [], note: "weekly_user_snapshots table not migrated yet" };
  }

  let week = opts.weekStart || null;
  if (!week && !opts.userId) {
    const latest = db.queryOne<{ week_start: string }>(
      "SELECT week_start FROM weekly_user_snapshots ORDER BY week_start DESC LIMIT 1"
    );
    week = latest?.week_start || null;
  }

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (week) {
    clauses.push("week_start = ?");
    params.push(week);
  }
  if (opts.userId) {
    clauses.push("user_id = ?");
    params.push(opts.userId);
  }
  if (opts.riskSegment) {
    clauses.push("risk_segment = ?");
    params.push(opts.riskSegment);
  }
  if (opts.maxHealthScore != null) {
    clauses.push("health_score <= ?");
    params.push(opts.maxHealthScore);
  }
  if (opts.maxDaysToExpiry != null) {
    clauses.push("days_to_expiry IS NOT NULL AND days_to_expiry <= ?");
    params.push(opts.maxDaysToExpiry);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));
  const offset = Math.max(0, opts.offset ?? 0);

  const rows = db.query<Row>(
    `SELECT * FROM weekly_user_snapshots ${where} ORDER BY week_start DESC, health_score ASC LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset
  );

  return {
    available: true,
    week_start: week,
    count: rows.length,
    rows: convertEpochs(stripPii(rows, "weekly_user_snapshots"), ["created_at"]),
  };
}

export function listIntelligenceReports(
  db: SqlDatabase,
  opts: { kind?: string | null; includeMarkdown?: boolean; limit?: number; offset?: number } = {}
): Record<string, unknown> {
  if (!db.hasTable("intelligence_reports")) {
    return { available: false, rows: [], note: "intelligence_reports table not migrated yet" };
  }

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (opts.kind) {
    clauses.push("kind = ?");
    params.push(opts.kind);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.max(1, Math.min(opts.limit ?? 20, 100));
  const offset = Math.max(0, opts.offset ?? 0);

  const cols = opts.includeMarkdown
    ? "*"
    : "id, kind, period_start, period_end, model, strategist_model, executive_summary, metrics_json, sql_queries_run, tokens_in, tokens_cached, tokens_out, cost_usd, created_at";

  const rows = db.query<Row>(
    `SELECT ${cols} FROM intelligence_reports ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset
  );
  return {
    available: true,
    count: rows.length,
    rows: convertEpochs(stripPii(rows, "intelligence_reports"), ["created_at"]),
  };
}

export function listIntelligenceActions(
  db: SqlDatabase,
  opts: {
    reportId?: string | null;
    assignee?: string | null;
    status?: string | null;
    priority?: string | null;
    limit?: number;
    offset?: number;
  } = {}
): Record<string, unknown> {
  if (!db.hasTable("intelligence_actions")) {
    return { available: false, rows: [], note: "intelligence_actions table not migrated yet" };
  }

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (opts.reportId) {
    clauses.push("report_id = ?");
    params.push(opts.reportId);
  }
  if (opts.assignee) {
    clauses.push("assignee = ?");
    params.push(opts.assignee);
  }
  if (opts.status) {
    clauses.push("status = ?");
    params.push(opts.status);
  }
  if (opts.priority) {
    clauses.push("priority = ?");
    params.push(opts.priority);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));
  const offset = Math.max(0, opts.offset ?? 0);

  const rows = db.query<Row>(
    `SELECT * FROM intelligence_actions ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset
  );
  return {
    available: true,
    count: rows.length,
    rows: convertEpochs(stripPii(rows, "intelligence_actions"), ["created_at", "updated_at"]),
  };
}

export function errorTelemetrySummary(
  db: SqlDatabase,
  opts: { userId?: string | null; path?: string | null; dateFrom?: string | null; dateTo?: string | null; limit?: number } = {}
): Record<string, unknown> {
  if (!db.hasTable("portal_error_logs")) {
    return { available: false, by_route: [], recent: [], note: "portal_error_logs table not migrated yet" };
  }

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (opts.userId) {
    clauses.push("user_id = ?");
    params.push(opts.userId);
  }
  if (opts.path) {
    clauses.push("path = ?");
    params.push(opts.path);
  }
  const [startMs, endMs] = parseDateRange(opts.dateFrom, opts.dateTo);
  if (startMs !== null) {
    clauses.push("created_at >= ?");
    params.push(startMs);
  }
  if (endMs !== null) {
    clauses.push("created_at <= ?");
    params.push(endMs);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));

  const byRoute = db.query<Row>(
    `SELECT method, path, status_code, COUNT(*) AS count, COUNT(DISTINCT user_id) AS affected_users FROM portal_error_logs ${where} GROUP BY method, path, status_code ORDER BY count DESC LIMIT 30`,
    ...params
  );
  const recent = db.query<Row>(
    `SELECT * FROM portal_error_logs ${where} ORDER BY created_at DESC LIMIT ?`,
    ...params,
    limit
  );

  return {
    available: true,
    by_route: byRoute,
    recent: convertEpochs(stripPii(recent, "portal_error_logs"), ["created_at"]),
  };
}

export function listSubscriptionEvents(
  db: SqlDatabase,
  opts: {
    userId?: string | null;
    eventType?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
    limit?: number;
    offset?: number;
  } = {}
): Record<string, unknown> {
  if (!db.hasTable("subscription_events")) {
    return { available: false, rows: [], note: "subscription_events table not migrated yet" };
  }

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (opts.userId) {
    clauses.push("user_id = ?");
    params.push(opts.userId);
  }
  if (opts.eventType) {
    clauses.push("event_type = ?");
    params.push(opts.eventType);
  }
  const [startMs, endMs] = parseDateRange(opts.dateFrom, opts.dateTo);
  if (startMs !== null) {
    clauses.push("created_at >= ?");
    params.push(startMs);
  }
  if (endMs !== null) {
    clauses.push("created_at <= ?");
    params.push(endMs);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));
  const offset = Math.max(0, opts.offset ?? 0);

  const rows = db.query<Row>(
    `SELECT * FROM subscription_events ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset
  );
  return {
    available: true,
    count: rows.length,
    rows: convertEpochs(stripPii(rows, "subscription_events"), ["created_at"]),
  };
}

export function listSupportChurnNotes(
  db: SqlDatabase,
  opts: {
    userId?: string | null;
    kind?: string | null;
    category?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
    limit?: number;
    offset?: number;
  } = {}
): Record<string, unknown> {
  if (!db.hasTable("support_churn_notes")) {
    return { available: false, rows: [], note: "support_churn_notes table not migrated yet" };
  }

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (opts.userId) {
    clauses.push("user_id = ?");
    params.push(opts.userId);
  }
  if (opts.kind) {
    clauses.push("kind = ?");
    params.push(opts.kind);
  }
  if (opts.category) {
    clauses.push("category = ?");
    params.push(opts.category);
  }
  const [startMs, endMs] = parseDateRange(opts.dateFrom, opts.dateTo);
  if (startMs !== null) {
    clauses.push("created_at >= ?");
    params.push(startMs);
  }
  if (endMs !== null) {
    clauses.push("created_at <= ?");
    params.push(endMs);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));
  const offset = Math.max(0, opts.offset ?? 0);

  const rows = db.query<Row>(
    `SELECT * FROM support_churn_notes ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset
  );
  return {
    available: true,
    count: rows.length,
    rows: convertEpochs(stripPii(rows, "support_churn_notes"), ["created_at"]),
  };
}
