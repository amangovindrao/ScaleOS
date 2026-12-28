// AI assistant tool registry, permission checks and intent routing (Prompt 5B).
import type { PeriodInput } from '../analytics/analytics-logic';

export type AiRiskLevel = 'read' | 'draft' | 'write' | 'destructive';

export interface AiToolDefinition {
  name: string;
  description: string;
  permission: string;
  riskLevel: AiRiskLevel;
  requiresConfirmation: boolean;
}

export const AI_TOOLS: readonly AiToolDefinition[] = [
  {
    name: 'finance_overview',
    description: 'Revenue, collections, outstanding receivables, expenses and net profit for a period',
    permission: 'finance.reports.read',
    riskLevel: 'read',
    requiresConfirmation: false,
  },
  {
    name: 'outstanding_invoices',
    description: 'Outstanding and overdue client invoices and aging buckets',
    permission: 'finance.invoices.read',
    riskLevel: 'read',
    requiresConfirmation: false,
  },
  {
    name: 'expense_summary',
    description: 'Expenses grouped by category for a period',
    permission: 'finance.expenses.read',
    riskLevel: 'read',
    requiresConfirmation: false,
  },
  {
    name: 'revenue_forecast',
    description: 'Monthly revenue trend and next-month projection',
    permission: 'finance.reports.read',
    riskLevel: 'read',
    requiresConfirmation: false,
  },
  {
    name: 'sales_pipeline',
    description: 'Lead funnel: new, qualified and converted leads and conversion rates',
    permission: 'analytics.dashboards.read',
    riskLevel: 'read',
    requiresConfirmation: false,
  },
  {
    name: 'client_summary',
    description: 'Clients by status and new clients in the period',
    permission: 'analytics.dashboards.read',
    riskLevel: 'read',
    requiresConfirmation: false,
  },
  {
    name: 'project_status',
    description: 'Projects by status with active and at-risk counts',
    permission: 'analytics.dashboards.read',
    riskLevel: 'read',
    requiresConfirmation: false,
  },
  {
    name: 'team_summary',
    description: 'Employees by status and active headcount',
    permission: 'analytics.dashboards.read',
    riskLevel: 'read',
    requiresConfirmation: false,
  },
];

export function findTool(name: string): AiToolDefinition | null {
  return AI_TOOLS.find((tool) => tool.name === name) ?? null;
}

/** Checks a granted permission list ("*", "finance.*", "finance.invoices.read" or exact keys). */
export function hasPermission(granted: readonly string[], required: string): boolean {
  const wanted = required.toLowerCase();
  for (const entry of granted) {
    const permission = entry.trim().toLowerCase();
    if (!permission) continue;
    if (permission === '*' || permission === wanted) return true;
    if (permission.endsWith('.*')) {
      const prefix = permission.slice(0, -1); // keep trailing dot
      if (wanted.startsWith(prefix)) return true;
    }
  }
  return false;
}

export interface ToolAuthorization {
  allowed: boolean;
  reason: 'allowed' | 'unknown_tool' | 'missing_permission';
  tool?: AiToolDefinition;
}

export function authorizeTool(toolName: string, grantedPermissions: readonly string[]): ToolAuthorization {
  const tool = findTool(toolName);
  if (!tool) return { allowed: false, reason: 'unknown_tool' };
  if (!hasPermission(grantedPermissions, tool.permission)) {
    return { allowed: false, reason: 'missing_permission', tool };
  }
  return { allowed: true, reason: 'allowed', tool };
}

export interface MatchedIntent {
  toolName: string;
  period: PeriodInput;
  confidence: number;
}

const INTENT_PATTERNS: readonly { toolName: string; pattern: RegExp; confidence: number }[] = [
  { toolName: 'outstanding_invoices', pattern: /\b(outstanding|overdue|unpaid|receivable|pending (payment|invoice)|dues|who owes)\b/i, confidence: 0.9 },
  { toolName: 'expense_summary', pattern: /\b(expense|expenses|spend|spending|spent|costs?)\b/i, confidence: 0.85 },
  { toolName: 'revenue_forecast', pattern: /\b(forecast|projection|predict|next month|trend)\b/i, confidence: 0.85 },
  { toolName: 'revenue_forecast', pattern: /\b(monthly|month by month) revenue\b/i, confidence: 0.8 },
  { toolName: 'sales_pipeline', pattern: /\b(leads?|pipeline|funnel|conversion|prospects?|deals?)\b/i, confidence: 0.85 },
  { toolName: 'project_status', pattern: /\b(projects?|delivery|deadlines?)\b/i, confidence: 0.8 },
  { toolName: 'team_summary', pattern: /\b(team|employees?|staff|headcount|hr)\b/i, confidence: 0.8 },
  { toolName: 'client_summary', pattern: /\b(clients?|customers?|accounts?)\b/i, confidence: 0.75 },
  { toolName: 'finance_overview', pattern: /\b(revenue|sales|income|profit|p&l|collected|collections|finance|financial|how (much|many) (did|have) we (earn|make|collect))\b/i, confidence: 0.8 },
];

export function extractPeriod(text: string): PeriodInput {
  const lowered = text.toLowerCase();
  if (/\b(today)\b/.test(lowered)) return { preset: 'today' };
  if (/\b(yesterday|last week|past week|7 days|this week)\b/.test(lowered)) return { preset: '7d' };
  if (/\b(last 30 days|30 days|past month|last month)\b/.test(lowered)) return { preset: '30d' };
  if (/\b(this quarter|quarter|q[1-4])\b/.test(lowered)) return { preset: 'quarter' };
  if (/\b(this year|year to date|ytd|annual|yearly)\b/.test(lowered)) return { preset: 'year' };
  if (/\b(this month|current month|month)\b/.test(lowered)) return { preset: 'month' };
  const explicit = lowered.match(/\b(20\d{2}-\d{2}-\d{2})\s+(?:to|until|-)\s+(20\d{2}-\d{2}-\d{2})\b/);
  if (explicit?.[1] && explicit[2]) return { preset: 'custom', from: explicit[1], to: explicit[2] };
  return { preset: 'month' };
}

export function matchIntent(text: string): MatchedIntent | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  for (const entry of INTENT_PATTERNS) {
    if (entry.pattern.test(trimmed)) {
      return { toolName: entry.toolName, period: extractPeriod(trimmed), confidence: entry.confidence };
    }
  }
  return null;
}

export function detectLanguage(text: string): string {
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
  if (/\b(kitna|kitne|kya|hai|kaise|batao|dikhao|kitni)\b/i.test(text)) return 'hi-IN';
  return 'en-IN';
}

export function buildDeterministicAnswer(toolName: string, result: Record<string, unknown>): string {
  const value = (key: string, fallback = 'n/a'): string => {
    const raw = result[key];
    if (raw === null || raw === undefined) return fallback;
    if (typeof raw === 'string' || typeof raw === 'number') return String(raw);
    return JSON.stringify(raw);
  };
  switch (toolName) {
    case 'finance_overview':
      return `For ${value('label')}: invoiced ${value('invoiced')}, collected ${value('collected')}, outstanding ${value('outstanding')}, overdue ${value('overdue')}, expenses ${value('expenses')}, net profit ${value('netProfit')}. Collection rate ${value('collectionRate')}%. Growth vs previous period ${value('growthPercent', 'n/a')}%.`;
    case 'outstanding_invoices':
      return `Outstanding receivables total ${value('total')} across ${value('invoiceCount')} invoices, of which ${value('overdue')} is overdue.`;
    case 'expense_summary':
      return `Expenses for ${value('label')} total ${value('total')} across ${value('categoryCount')} categories; largest: ${value('largestCategory')} (${value('largestAmount')}).`;
    case 'revenue_forecast':
      return `Revenue trend is ${value('trend')} with ${value('changePercent')}% change. Next month projection: ${value('forecast')} (last 3-month average).`;
    case 'sales_pipeline':
      return `Leads: ${value('total')} total, ${value('newLeads')} new, ${value('qualified')} qualified (${value('qualifyRate')}%), ${value('converted')} converted (${value('convertRate')}%) in this period.`;
    case 'client_summary':
      return `Clients: ${value('total')} total, ${value('active')} active, ${value('newClients')} added in this period, ${value('churned')} moved out of active.`;
    case 'project_status':
      return `Projects: ${value('total')} total, ${value('active')} active, ${value('atRisk')} at risk, ${value('completed')} completed.`;
    case 'team_summary':
      return `Team: ${value('total')} employees, ${value('active')} active, ${value('onboarding')} onboarding, ${value('onLeave')} on leave/notice.`;
    default:
      return 'I could not summarise this result.';
  }
}
