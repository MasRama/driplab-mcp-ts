/**
 * Dripsender MCP server — read-only analytics over the Dripsender SQLite database.
 * 32 tools, all prefixed `dripsender_`.
 */

import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import * as q from "./core/queries.ts";
import * as dq from "./core/dripsender-queries.ts";
import * as mq from "./core/message-queries.ts";
import * as iq from "./core/intelligence-queries.ts";
import {
  type ServerConfig,
  camelArgs,
  createDbLazy,
  json,
  runServer,
} from "./server-factory.ts";

const config: ServerConfig = {
  product: "dripsender",
  name: "dripsender-mcp",
  defaultPort: 8101,
  dbEnvVar: "DRIPSENDER_DB_PATH",
  defaultDbPath: "devdb copy.sqlite3",
};

const getDb = createDbLazy(config);
const server = new McpServer({ name: config.name, version: "0.1.0" });

// -- users -------------------------------------------------------------------

server.registerTool(
  "dripsender_list_users",
  {
    description: "List Dripsender users. Search matches name/email/phone. Dates are ISO-8601.",
    inputSchema: z.object({
      search: z.string().optional().nullable(),
      paid_only: z.boolean().optional(),
      suspended: z.boolean().optional().nullable(),
      plan_id: z.string().optional().nullable(),
      is_admin: z.boolean().optional().nullable(),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(q.listUsers(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_get_user",
  {
    description:
      "Get a Dripsender user's full profile: plan, WhatsApp count, purchase stats, referred_by (the affiliate who referred this user), affiliate_stats (this user's own results as an affiliate), balance.",
    inputSchema: z.object({
      user_id: z.string().optional().nullable(),
      email: z.string().optional().nullable(),
    }),
  },
  async (args) => {
    const result = q.getUserDetail(getDb(), args.user_id, args.email);
    return { content: [{ type: "text", text: json(result ?? { error: "user not found" }) }] };
  }
);

// -- orders ------------------------------------------------------------------

server.registerTool(
  "dripsender_list_orders",
  {
    description:
      "List Dripsender orders (sales). Filter by status, order_type (plan|token), user, affiliate, gateway, coupon, product, date range. Amounts are in IDR.",
    inputSchema: z.object({
      status: z.string().optional().nullable(),
      order_type: z.string().optional().nullable(),
      user_id: z.string().optional().nullable(),
      affiliate_id: z.string().optional().nullable(),
      payment_gateway: z.string().optional().nullable(),
      coupon_code: z.string().optional().nullable(),
      product: z.string().optional().nullable(),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(q.listOrders(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_get_order",
  {
    description: "Get a single Dripsender order with joined user, plan, and coupon details.",
    inputSchema: z.object({ order_id: z.string() }),
  },
  async (args) => {
    const result = q.getOrder(getDb(), args.order_id);
    return { content: [{ type: "text", text: json(result ?? { error: "order not found" }) }] };
  }
);

server.registerTool(
  "dripsender_order_stats",
  {
    description:
      "Aggregate Dripsender order statistics. group_by: status|product|gateway|order_type|day|month. Revenue is in IDR.",
    inputSchema: z.object({
      group_by: z.string().optional().default("status"),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(q.orderStats(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_list_abandoned",
  {
    description:
      "List Dripsender abandoned checkouts: stuck in InitiateCheckout/AddPaymentInfo for >hours with no Purchase.",
    inputSchema: z.object({
      hours: z.number().optional().default(24),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(q.listAbandonedCheckouts(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_list_token_purchases",
  {
    description:
      "List Dripsender token purchases (order_type='token'), joined with token package titles. Use this to track ChatGPT/AI token top-ups. Amounts are in IDR.",
    inputSchema: z.object({
      user_id: z.string().optional().nullable(),
      status: z.string().optional().nullable(),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(dq.listTokenPurchases(getDb(), camelArgs(args))) }] })
);

// -- plans -------------------------------------------------------------------

server.registerTool(
  "dripsender_list_plans",
  {
    description: "List Dripsender subscription plans with pricing, duration, and plan_type.",
    inputSchema: z.object({ active_only: z.boolean().optional().default(true) }),
  },
  async (args) => ({ content: [{ type: "text", text: json(q.listPlans(getDb(), args.active_only)) }] })
);

server.registerTool(
  "dripsender_get_plan",
  {
    description: "Get a Dripsender plan with subscriber count and revenue.",
    inputSchema: z.object({ plan_id: z.string() }),
  },
  async (args) => {
    const result = q.getPlan(getDb(), args.plan_id);
    return { content: [{ type: "text", text: json(result ?? { error: "plan not found" }) }] };
  }
);

// -- coupons -----------------------------------------------------------------

server.registerTool(
  "dripsender_list_coupons",
  {
    description: "List Dripsender coupons. Filter by status (active/inactive) and validity date range.",
    inputSchema: z.object({
      status: z.string().optional().nullable(),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(q.listCoupons(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_get_coupon",
  {
    description: "Get a Dripsender coupon by code or ID, with usage stats and recent usage log.",
    inputSchema: z.object({
      code: z.string().optional().nullable(),
      coupon_id: z.string().optional().nullable(),
    }),
  },
  async (args) => {
    const result = q.getCoupon(getDb(), camelArgs(args));
    return { content: [{ type: "text", text: json(result ?? { error: "coupon not found" }) }] };
  }
);

// -- whatsapp ----------------------------------------------------------------

server.registerTool(
  "dripsender_list_whatsapps",
  {
    description: "List Dripsender WhatsApp devices. Filter by user, connection status, server.",
    inputSchema: z.object({
      user_id: z.string().optional().nullable(),
      status: z.string().optional().nullable(),
      server_id: z.string().optional().nullable(),
      include_deleted: z.boolean().optional().default(false),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(q.listWhatsapps(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_get_whatsapp",
  {
    description:
      "Get a Dripsender WhatsApp device with permissions, Google connections, AI integrations.",
    inputSchema: z.object({ whatsapp_id: z.string() }),
  },
  async (args) => {
    const result = q.getWhatsappDetail(getDb(), args.whatsapp_id);
    return { content: [{ type: "text", text: json(result ?? { error: "whatsapp device not found" }) }] };
  }
);

server.registerTool(
  "dripsender_whatsapp_health",
  {
    description:
      "Dripsender WhatsApp server health: capacity, usage, device status breakdown per server.",
    inputSchema: z.object({}),
  },
  async () => ({ content: [{ type: "text", text: json(q.whatsappHealth(getDb())) }] })
);

// -- affiliate ---------------------------------------------------------------

server.registerTool(
  "dripsender_list_affiliates",
  {
    description:
      "List Dripsender affiliates (users who referred other users or were credited with orders), ranked by sort_by. affiliate_stats: referred_users = users whose affiliate_id is this affiliate; orders = all orders credited to them; paid_orders and commission count Purchase/Complete orders only.",
    inputSchema: z.object({
      sort_by: z.enum(["commission", "paid_orders", "referred_users"]).optional().default("commission"),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(q.listAffiliates(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_get_affiliate",
  {
    description:
      "Get a Dripsender affiliate's detail: affiliate_stats, referred users, referral sales, withdrawals, merchant payouts. affiliate_id is the affiliate's user id or public affiliate code.",
    inputSchema: z.object({ affiliate_id: z.string() }),
  },
  async (args) => {
    const result = q.getAffiliateDetail(getDb(), args.affiliate_id);
    return { content: [{ type: "text", text: json(result ?? { error: "affiliate not found" }) }] };
  }
);

// -- feedback + activity -----------------------------------------------------

server.registerTool(
  "dripsender_list_feedbacks",
  {
    description: "List Dripsender feedback/testimonials. Filter by type and rating range.",
    inputSchema: z.object({
      type: z.string().optional().nullable(),
      min_rating: z.number().optional().nullable(),
      max_rating: z.number().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(q.listFeedbacks(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_user_activity",
  {
    description: "Get Dripsender user activity: tracking counters and recent events.",
    inputSchema: z.object({ user_id: z.string(), events: z.boolean().optional().default(true) }),
  },
  async (args) => ({ content: [{ type: "text", text: json(q.userActivity(getDb(), args.user_id, args.events)) }] })
);

// -- dripsender-only: payouts ------------------------------------------------

server.registerTool(
  "dripsender_list_payouts",
  {
    description:
      "List Dripsender merchant payouts (affiliate commission withdrawals via Xendit). Filter by status (pending/complete/failed), user, date range. Amounts in IDR.",
    inputSchema: z.object({
      status: z.string().optional().nullable(),
      user_id: z.string().optional().nullable(),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(dq.listPayouts(getDb(), camelArgs(args))) }] })
);

// -- dripsender-only: premium plugins ----------------------------------------

server.registerTool(
  "dripsender_list_premium_plugins",
  {
    description:
      "List Dripsender premium plugins available for activation (e.g. Berdu.id, Custom Actions).",
    inputSchema: z.object({ active_only: z.boolean().optional().default(true) }),
  },
  async (args) => ({ content: [{ type: "text", text: json(dq.listPremiumPlugins(getDb(), args.active_only)) }] })
);

server.registerTool(
  "dripsender_list_user_plugins",
  {
    description:
      "List Dripsender user-plugin activations. See which users activated which premium plugins.",
    inputSchema: z.object({
      user_id: z.string().optional().nullable(),
      plugin_id: z.string().optional().nullable(),
      active_only: z.boolean().optional().default(true),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(dq.listUserPlugins(getDb(), camelArgs(args))) }] })
);

// -- dripsender-only: website syncs ------------------------------------------

server.registerTool(
  "dripsender_list_website_syncs",
  {
    description:
      "List Dripsender website sync jobs (Firecrawl-based). Use include_pages=true to get synced pages. Useful for troubleshooting RAG/knowledge base sync status.",
    inputSchema: z.object({
      wa_id: z.string().optional().nullable(),
      status: z.string().optional().nullable(),
      include_pages: z.boolean().optional().default(false),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(dq.listWebsiteSyncs(getDb(), camelArgs(args))) }] })
);

// -- dripsender-only: training data ------------------------------------------

server.registerTool(
  "dripsender_list_training_data",
  {
    description:
      "List Dripsender Chat AI training data files per WhatsApp device. Track file processing status (pending/completed/failed) for knowledge base uploads.",
    inputSchema: z.object({
      wa_id: z.string().optional().nullable(),
      status: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(dq.listTrainingDataFiles(getDb(), camelArgs(args))) }] })
);

// -- message analytics (WA server HTTP API + portal counters) ----------------

const waServerDbDir = process.env.DRIPSENDER_WA_SERVER_DB_DIR || "";

server.registerTool(
  "dripsender_message_stats",
  {
    description:
      "Aggregate outbound WhatsApp message counts per Dripsender user (paid vs free). Combines portal persistent counters (total_sent_count, chat_ai_sent_count) with WA server queue scan via HTTP (GET {connect_url}/api/queue/stats).",
    inputSchema: z.object({
      paid_only: z.boolean().optional().nullable(),
      free_only: z.boolean().optional().nullable(),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({
    content: [{ type: "text", text: json(await mq.messageStatsByUser(getDb(), waServerDbDir, camelArgs(args))) }],
  })
);

server.registerTool(
  "dripsender_device_message_stats",
  {
    description:
      "Per-device Dripsender WhatsApp message breakdown by status, source, daily counts (last 30 days), and recent messages via HTTP (GET {connect_url}/api/queue/stats), plus portal persistent counters.",
    inputSchema: z.object({
      whatsapp_id: z.string(),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
      recent_limit: z.number().optional().default(20),
    }),
  },
  async (args) => ({
    content: [
      {
        type: "text",
        text: json(await mq.deviceMessageStats(getDb(), waServerDbDir, args.whatsapp_id, camelArgs(args))),
      },
    ],
  })
);

// -- dripsender intelligence & telemetry -------------------------------------

server.registerTool(
  "dripsender_instance_health",
  {
    description:
      "Fetch PII-free operational health & feature adoption summary for a Dripsender WA device from its engine (GET {connect_url}/api/stats/health?days=7): queue failed rate, Agent AI run failures/latency/knowledge gaps, and active feature counts.",
    inputSchema: z.object({
      whatsapp_id: z.string(),
      days: z.number().optional().default(7),
    }),
  },
  async (args) => ({
    content: [{ type: "text", text: json(await iq.getInstanceHealth(getDb(), args.whatsapp_id, args.days)) }],
  })
);

server.registerTool(
  "dripsender_weekly_snapshots",
  {
    description:
      "List weekly point-in-time user snapshots (weekly_user_snapshots) with health_score, risk_segment, 7-day deltas, disconnects, agent_runs, and days_to_expiry. Defaults to the latest week_start.",
    inputSchema: z.object({
      week_start: z.string().optional().nullable(),
      user_id: z.string().optional().nullable(),
      risk_segment: z.string().optional().nullable(),
      max_health_score: z.number().optional().nullable(),
      max_days_to_expiry: z.number().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(iq.listWeeklySnapshots(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_intelligence_reports",
  {
    description:
      "List saved Dripsender Intelligence reports (weekly/daily/ex_user) with executive summaries, metrics, SQL query counts, token usage, and USD cost.",
    inputSchema: z.object({
      kind: z.string().optional().nullable(),
      include_markdown: z.boolean().optional().default(false),
      limit: z.number().optional().default(20),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(iq.listIntelligenceReports(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_intelligence_actions",
  {
    description:
      "List Dripsender Intelligence Weekly Action Plan items with PIC assignee, priority (p0-p3), rationale, estimated IDR impact, status (open|in_progress|done|skipped), outcome_note, and next-week evaluation_verdict.",
    inputSchema: z.object({
      report_id: z.string().optional().nullable(),
      assignee: z.string().optional().nullable(),
      status: z.string().optional().nullable(),
      priority: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(iq.listIntelligenceActions(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_error_telemetry",
  {
    description:
      "Summarize portal HTTP 5xx errors (portal_error_logs) grouped by route & status code plus recent scrubbed entries. Useful for detecting silent technical friction before users contact CS.",
    inputSchema: z.object({
      user_id: z.string().optional().nullable(),
      path: z.string().optional().nullable(),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(iq.errorTelemetrySummary(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_subscription_events",
  {
    description:
      "List immutable plan & token lifecycle events (subscription_events): new, renew, upgrade, downgrade, token_topup, suspend, unsuspend.",
    inputSchema: z.object({
      user_id: z.string().optional().nullable(),
      event_type: z.string().optional().nullable(),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(iq.listSubscriptionEvents(getDb(), camelArgs(args))) }] })
);

server.registerTool(
  "dripsender_support_notes",
  {
    description:
      "List internal CS complaint, churn_reason, rescue_followup, and feedback notes (support_churn_notes) to correlate technical signals with real customer conversations.",
    inputSchema: z.object({
      user_id: z.string().optional().nullable(),
      kind: z.string().optional().nullable(),
      category: z.string().optional().nullable(),
      date_from: z.string().optional().nullable(),
      date_to: z.string().optional().nullable(),
      limit: z.number().optional().default(50),
      offset: z.number().optional().default(0),
    }),
  },
  async (args) => ({ content: [{ type: "text", text: json(iq.listSupportChurnNotes(getDb(), camelArgs(args))) }] })
);

// -- entry -------------------------------------------------------------------

runServer(server, config);
