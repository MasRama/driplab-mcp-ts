import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { SqlDatabase } from "../src/core/db.ts";
import {
  errorTelemetrySummary,
  listIntelligenceActions,
  listIntelligenceReports,
  listSubscriptionEvents,
  listSupportChurnNotes,
  listWeeklySnapshots,
} from "../src/core/intelligence-queries.ts";

function makeTempDb(setupSql: string): { db: SqlDatabase; cleanup: () => void } {
  const file = path.join(os.tmpdir(), `driplab-mcp-test-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite3`);
  const raw = new Database(file);
  raw.exec(setupSql);
  raw.close();
  const db = new SqlDatabase(file, "dripsender");
  return {
    db,
    cleanup: () => {
      fs.rmSync(file, { force: true });
    },
  };
}

test("gracefully degrades when intelligence tables are not migrated yet", () => {
  const { db, cleanup } = makeTempDb("CREATE TABLE users (id TEXT PRIMARY KEY);");
  try {
    assert.equal(listWeeklySnapshots(db).available, false);
    assert.equal(listIntelligenceReports(db).available, false);
    assert.equal(listIntelligenceActions(db).available, false);
    assert.equal(errorTelemetrySummary(db).available, false);
    assert.equal(listSubscriptionEvents(db).available, false);
    assert.equal(listSupportChurnNotes(db).available, false);
  } finally {
    cleanup();
  }
});

test("queries weekly snapshots, reports, actions, errors, subscriptions, and support notes", () => {
  const now = Date.UTC(2026, 11, 21, 0, 0, 0);
  const { db, cleanup } = makeTempDb(`
    CREATE TABLE weekly_user_snapshots (
      id TEXT PRIMARY KEY, week_start TEXT, user_id TEXT, plan_id TEXT,
      is_annual INTEGER, paid_user INTEGER, membership_date TEXT, days_to_expiry INTEGER,
      chat_gpt_token INTEGER, connected_devices INTEGER, total_devices INTEGER,
      total_sent_count INTEGER, chat_ai_sent_count INTEGER, delta_sent_7d INTEGER,
      delta_chat_ai_7d INTEGER, disconnects_7d INTEGER, logouts_7d INTEGER,
      agent_runs_7d INTEGER, agent_failed_7d INTEGER, agent_charged_tokens_7d INTEGER,
      queue_failed_7d INTEGER, portal_errors_7d INTEGER, activity_events_7d INTEGER,
      active_features_json TEXT, health_score INTEGER, risk_segment TEXT, created_at INTEGER
    );
    INSERT INTO weekly_user_snapshots VALUES (
      's1', '2026-12-21', 'u1', 'p1', 0, 1, '2026-12-28', 7, 1000, 1, 1,
      500, 100, 50, 10, 4, 1, 20, 2, 1500, 3, 1, 8, '["campaign"]', 42, 'at_risk', ${now}
    );

    CREATE TABLE intelligence_reports (
      id TEXT PRIMARY KEY, kind TEXT, period_start TEXT, period_end TEXT,
      model TEXT, strategist_model TEXT, executive_summary TEXT, report_markdown TEXT,
      metrics_json TEXT, sql_queries_run INTEGER, tokens_in INTEGER, tokens_cached INTEGER,
      tokens_out INTEGER, cost_usd REAL, created_at INTEGER
    );
    INSERT INTO intelligence_reports VALUES (
      'r1', 'weekly', '2026-12-14', '2026-12-21', 'deepseek-v4.1-flash', NULL,
      'Summary ok', '# Full MD', '{}', 5, 10000, 4000, 1200, 0.002, ${now}
    );

    CREATE TABLE intelligence_actions (
      id TEXT PRIMARY KEY, report_id TEXT, assignee TEXT, priority TEXT, category TEXT,
      title TEXT, rationale TEXT, evidence_json TEXT, target_user_ids_json TEXT,
      estimated_impact_idr INTEGER, success_metric TEXT, status TEXT, outcome_note TEXT,
      evaluated_by_report_id TEXT, evaluation_verdict TEXT, created_at INTEGER, updated_at INTEGER
    );
    INSERT INTO intelligence_actions VALUES (
      'a1', 'r1', 'Ram', 'p0', 'bug_fix', 'Fix disconnect spike', 'Server-1 disconnects high',
      '{}', '["u1"]', 1500000, 'Disconnects < 5', 'open', NULL, NULL, NULL, ${now}, ${now}
    );

    CREATE TABLE portal_error_logs (
      id TEXT PRIMARY KEY, user_id TEXT, method TEXT, path TEXT, status_code INTEGER,
      error_code TEXT, error_message TEXT, duration_ms INTEGER, created_at INTEGER
    );
    INSERT INTO portal_error_logs VALUES (
      'e1', 'u1', 'POST', '/auth/whatsapp/:uuid/send', 500, 'TIMEOUT', 'Upstream timeout', 5000, ${now}
    );

    CREATE TABLE subscription_events (
      id TEXT PRIMARY KEY, user_id TEXT, sale_id TEXT, event_type TEXT, from_plan_id TEXT,
      to_plan_id TEXT, amount INTEGER, membership_before TEXT, membership_after TEXT,
      meta_json TEXT, created_at INTEGER
    );
    INSERT INTO subscription_events VALUES (
      'sub1', 'u1', 'sale1', 'renew', 'p1', 'p1', 150000, '2026-12-28', '2027-01-28', '{}', ${now}
    );

    CREATE TABLE support_churn_notes (
      id TEXT PRIMARY KEY, user_id TEXT, whatsapp_id TEXT, kind TEXT, category TEXT,
      severity TEXT, summary TEXT, recorded_by TEXT, created_at INTEGER
    );
    INSERT INTO support_churn_notes VALUES (
      'n1', 'u1', 'wa1', 'complaint', 'wa_disconnect', 'high', 'Sering logout pagi hari', 'Agung', ${now}
    );
  `);

  try {
    const snaps = listWeeklySnapshots(db, { riskSegment: "at_risk" });
    assert.equal(snaps.available, true);
    assert.equal(snaps.count, 1);
    assert.equal(snaps.week_start, "2026-12-21");

    const reports = listIntelligenceReports(db, { kind: "weekly", includeMarkdown: false });
    assert.equal(reports.count, 1);
    assert.equal("report_markdown" in (reports.rows as any[])[0], false);

    const actions = listIntelligenceActions(db, { assignee: "Ram", priority: "p0" });
    assert.equal(actions.count, 1);

    const errs = errorTelemetrySummary(db, { userId: "u1" });
    assert.equal((errs.by_route as any[]).length, 1);
    assert.equal((errs.recent as any[]).length, 1);

    const subs = listSubscriptionEvents(db, { eventType: "renew" });
    assert.equal(subs.count, 1);

    const notes = listSupportChurnNotes(db, { kind: "complaint" });
    assert.equal(notes.count, 1);
  } finally {
    cleanup();
  }
});
