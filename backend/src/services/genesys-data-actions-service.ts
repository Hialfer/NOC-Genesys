import { AppError } from "../errors/app-error.js";
import { getSnapshot as getApiTelemetry } from "./api-telemetry.js";
import { genesysRequest, getGenesysAuth } from "./genesys-client.js";

export interface DataActionSummary {
  id: string;
  name: string;
  category: string;
  integrationId: string | null;
  version: number | null;
  secure: boolean;
  successPercent: number | null;
  executions: number | null;
  errorCount: number | null;
  averageDurationSeconds: number | null;
  percent95DurationSeconds: number | null;
  percent99DurationSeconds: number | null;
  errors429: number | null;
  errors5xx: number | null;
  errorPercent: number | null;
  errorStatuses: string[];
}

export interface DataActionCategorySummary {
  name: string;
  count: number;
  executions: number | null;
  errorCount: number | null;
  averageDurationSeconds: number | null;
  percent95DurationSeconds: number | null;
  percent99DurationSeconds: number | null;
  errorPercent: number | null;
  errors429: number | null;
  errors5xx: number | null;
}

export interface OAuthClientSummary {
  id: string;
  name: string;
  description: string | null;
  state: string;
  authorizedGrantType: string;
  accessTokenValiditySeconds: number | null;
  allowedIPAddresses: string[];
  registeredRedirectUri: string[];
  roles: string[];
  allDivisions: boolean;
  dateCreated: string | null;
  dateModified: string | null;
  serviceUsage: string;
  securityRisk: "Crítico" | "Advertencia" | "Seguro";
  riskReasons: string[];
}

export interface PlatformHealthSummary {
  region: string;
  oauthStatus: "Operativo" | "Degradado" | "Sin datos";
  oauthExpiresInSeconds: number | null;
  inventoryLatencyMs: number;
  http429: number | null;
  http500: number | null;
  http502: number | null;
  http503: number | null;
  http504: number | null;
  timeoutCount: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
}

interface ActionAggregateResult {
  group?: {
    actionId?: string;
    actionCategory?: string;
    responseStatus?: string;
  };
  data?: Array<{
    metrics?: Array<{
      metric?: string;
      stats?: {
        count?: number;
        sum?: number;
        p95?: number;
        p99?: number;
      };
    }>;
  }>;
}

function toSeconds(ms: number | undefined): number | null {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
  return Number((ms / 1000).toFixed(2));
}

function isSuccessStatus(status: string | undefined): boolean {
  if (!status) return false;
  const code = Number(status);
  return Number.isFinite(code) && code >= 200 && code < 300;
}

async function queryActionAggregates(
  organizationId: string,
  interval: string,
  groupBy?: string[]
): Promise<ActionAggregateResult[]> {
  const body = await genesysRequest<{ results?: ActionAggregateResult[] }>(
    organizationId,
    "/api/v2/analytics/actions/aggregates/query",
    {
      method: "POST",
      body: groupBy?.length
        ? { interval, groupBy, metrics: ["tTotalExecution"] }
        : { interval, metrics: ["tTotalExecution"] }
    }
  );
  return body.results ?? [];
}

function formatGrantUsage(grantType: string, redirectUris: string[], description: string | null): string {
  const base =
    grantType === "CLIENT-CREDENTIALS"
      ? "API / Backend (Client Credentials)"
      : grantType === "CODE"
        ? "App Web / OAuth Code"
        : grantType === "TOKEN"
          ? "App Web (Implicit Token)"
          : grantType || "OAuth";
  const firstRedirect = redirectUris[0];
  if (firstRedirect) {
    try {
      const host = new URL(firstRedirect).host;
      return description ? `${base} · ${host} · ${description}` : `${base} · ${host}`;
    } catch {
      return description ? `${base} · ${description}` : base;
    }
  }
  return description ? `${base} · ${description}` : base;
}

async function fetchOAuthSecurityInventory(organizationId: string): Promise<{
  clients: OAuthClientSummary[];
  error: string | null;
}> {
  try {
    const [clientsRes, roleMap] = await Promise.all([
      genesysRequest<{
        entities?: Array<{
          id?: string;
          name?: string;
          description?: string;
          state?: string;
          authorizedGrantType?: string;
          accessTokenValiditySeconds?: number;
          allowedIPAddresses?: string[];
          registeredRedirectUri?: string[];
          roleIds?: string[];
          roleDivisions?: Array<{ roleId?: string; divisionId?: string }>;
          dateCreated?: string;
          dateModified?: string;
        }>;
      }>(organizationId, "/api/v2/oauth/clients?pageSize=100"),
      (async () => {
        const map = new Map<string, string>();
        try {
          for (let pageNumber = 1; pageNumber <= 5; pageNumber++) {
            const rolesRes = await genesysRequest<{
              entities?: Array<{ id?: string; name?: string }>;
              pageCount?: number;
            }>(organizationId, `/api/v2/authorization/roles?pageSize=200&pageNumber=${pageNumber}`);
            for (const role of rolesRes.entities ?? []) {
              if (role.id && role.name) map.set(role.id, role.name);
            }
            if (!rolesRes.pageCount || pageNumber >= rolesRes.pageCount) break;
          }
        } catch {
          // graceful if 403
        }
        return map;
      })()
    ]);

    const nowMs = Date.now();
    const clients: OAuthClientSummary[] = (clientsRes.entities ?? []).map((client) => {
      const state = client.state ?? "unknown";
      const isActive = state === "active";
      const grantType = client.authorizedGrantType ?? "UNKNOWN";
      const allowedIPs = Array.isArray(client.allowedIPAddresses)
        ? client.allowedIPAddresses.filter(Boolean)
        : [];
      const redirectUris = Array.isArray(client.registeredRedirectUri)
        ? client.registeredRedirectUri.filter(Boolean)
        : [];
      const rawRoleIds = [
        ...(client.roleIds ?? []),
        ...((client.roleDivisions ?? []).map((rd) => rd.roleId).filter((id): id is string => Boolean(id)))
      ];
      const uniqueRoleIds = [...new Set(rawRoleIds)];
      const roles = uniqueRoleIds.map((id) =>
        roleMap.get(id) ?? (roleMap.size === 0 ? "Rol asignado (sin permiso authorization:role:view)" : id)
      );
      const hasAdminRole = roles.some((r) => /admin|master|super/i.test(r));
      const allDivisions = (client.roleDivisions ?? []).some((rd) => rd.divisionId === "*");
      const validity = typeof client.accessTokenValiditySeconds === "number" ? client.accessTokenValiditySeconds : null;
      const dateCreated = client.dateCreated ?? null;
      const dateModified = client.dateModified ?? null;
      const modifiedAgeHours = dateModified ? (nowMs - Date.parse(dateModified)) / (1000 * 60 * 60) : null;

      const riskReasons: string[] = [];
      let isCritical = false;
      let isWarning = false;

      if (isActive) {
        if (hasAdminRole && allowedIPs.length === 0) {
          isCritical = true;
          riskReasons.push("Rol Admin sin restricción de IP");
        }
        if (modifiedAgeHours !== null && !Number.isNaN(modifiedAgeHours) && modifiedAgeHours <= 48) {
          isCritical = true;
          riskReasons.push("Modificado en las últimas 48 h");
        } else if (modifiedAgeHours !== null && !Number.isNaN(modifiedAgeHours) && modifiedAgeHours <= 168) {
          isWarning = true;
          riskReasons.push("Modificado en los últimos 7 días");
        }
        if (grantType === "TOKEN") {
          isCritical = true;
          riskReasons.push("Grant Implicit (TOKEN) inseguro");
        }
        if (redirectUris.some((u) => /^http:\/\/(?!localhost|127\.0\.0\.1)/i.test(u))) {
          isCritical = true;
          riskReasons.push("Redirect URI sin HTTPS");
        }
        if (validity !== null && validity > 86400) {
          isWarning = true;
          riskReasons.push(`Token de larga duración (${Math.round(validity / 86400)} días)`);
        }
        if (grantType === "CLIENT-CREDENTIALS" && allowedIPs.length === 0 && !hasAdminRole) {
          isWarning = true;
          riskReasons.push("Sin lista de IPs permitidas");
        }
        if (hasAdminRole && allDivisions && allowedIPs.length > 0) {
          isWarning = true;
          riskReasons.push("Rol Admin en todas las divisiones (*)");
        }
      }

      const securityRisk: OAuthClientSummary["securityRisk"] = isCritical
        ? "Crítico"
        : isWarning
          ? "Advertencia"
          : "Seguro";

      return {
        id: String(client.id ?? ""),
        name: typeof client.name === "string" ? client.name : "Sin nombre",
        description: typeof client.description === "string" && client.description.trim() ? client.description.trim() : null,
        state,
        authorizedGrantType: grantType,
        accessTokenValiditySeconds: validity,
        allowedIPAddresses: allowedIPs,
        registeredRedirectUri: redirectUris,
        roles,
        allDivisions,
        dateCreated,
        dateModified,
        serviceUsage: formatGrantUsage(grantType, redirectUris, typeof client.description === "string" ? client.description.trim() : null),
        securityRisk,
        riskReasons
      };
    });

    const riskOrder = { Crítico: 0, Advertencia: 1, Seguro: 2 };
    clients.sort(
      (a, b) =>
        (a.state === "active" ? 0 : 1) - (b.state === "active" ? 0 : 1) ||
        riskOrder[a.securityRisk] - riskOrder[b.securityRisk] ||
        a.name.localeCompare(b.name)
    );

    return { clients, error: null };
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 429)) {
      throw error;
    }
    return {
      clients: [],
      error: error instanceof Error ? error.message : "No se pudieron consultar los clientes OAuth."
    };
  }
}

export async function getIntegrationsAlerts(organizationId: string): Promise<
  Array<{
    id: string;
    severity: "Info" | "Advertencia" | "Crítica";
    component: string;
    message: string;
  }>
> {
  const data = await listDataActions(organizationId);
  const alerts: Array<{
    id: string;
    severity: "Info" | "Advertencia" | "Crítica";
    component: string;
    message: string;
  }> = [];

  const criticalActions = data.actions
    .filter(
      (a) =>
        (a.errors5xx ?? 0) > 0 ||
        (a.errors429 ?? 0) > 0 ||
        ((a.errorPercent ?? 0) >= 5 && (a.errorCount ?? 0) > 0)
    )
    .sort((a, b) => (b.errorCount ?? 0) - (a.errorCount ?? 0));

  const warningActions = data.actions
    .filter(
      (a) =>
        !criticalActions.includes(a) &&
        ((a.errorCount ?? 0) > 0 || (a.percent95DurationSeconds ?? 0) >= 3)
    )
    .sort((a, b) => (b.errorCount ?? 0) - (a.errorCount ?? 0));

  if (criticalActions.length > 0) {
    const detail = criticalActions
      .slice(0, 3)
      .map((a) => `${a.name} (${a.errorPercent}% · ${a.errorCount} fallos)`)
      .join(", ");
    alerts.push({
      id: `${organizationId}-da-critical`,
      severity: "Crítica",
      component: "Data Actions",
      message: `${criticalActions.length} Data Action(s) con fallos críticos hoy: ${detail}.`
    });
  }

  if (warningActions.length > 0) {
    const detail = warningActions
      .slice(0, 3)
      .map((a) =>
        (a.errorCount ?? 0) > 0
          ? `${a.name} (${a.errorPercent}%)`
          : `${a.name} (P95 ${a.percent95DurationSeconds}s)`
      )
      .join(", ");
    alerts.push({
      id: `${organizationId}-da-warning`,
      severity: "Advertencia",
      component: "Data Actions",
      message: `${warningActions.length} Data Action(s) con advertencias hoy: ${detail}.`
    });
  }

  const activeOAuth = data.oauthClients.filter((c) => c.state === "active");
  const criticalOAuth = activeOAuth.filter((c) => c.securityRisk === "Crítico");
  const warningOAuth = activeOAuth.filter((c) => c.securityRisk === "Advertencia");

  if (criticalOAuth.length > 0) {
    const detail = criticalOAuth
      .slice(0, 3)
      .map((c) => `${c.name} (${c.riskReasons.join(", ")})`)
      .join("; ");
    alerts.push({
      id: `${organizationId}-oauth-critical`,
      severity: "Crítica",
      component: "Seguridad OAuth",
      message: `${criticalOAuth.length} cliente(s) OAuth con exposición crítica: ${detail}.`
    });
  }

  if (warningOAuth.length > 0) {
    const detail = warningOAuth
      .slice(0, 3)
      .map((c) => `${c.name} (${c.riskReasons.join(", ")})`)
      .join("; ");
    alerts.push({
      id: `${organizationId}-oauth-warning`,
      severity: "Advertencia",
      component: "Seguridad OAuth",
      message: `${warningOAuth.length} cliente(s) OAuth con advertencia de seguridad: ${detail}.`
    });
  }

  return alerts;
}

const DATA_ACTIONS_CACHE_TTL_MS = 10_000;
const dataActionsCache = new Map<
  string,
  { expiresAt: number; data: Awaited<ReturnType<typeof computeListDataActions>> }
>();
const dataActionsInflight = new Map<string, Promise<Awaited<ReturnType<typeof computeListDataActions>>>>();

export async function listDataActions(organizationId: string) {
  const cached = dataActionsCache.get(organizationId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const existing = dataActionsInflight.get(organizationId);
  if (existing) return existing;

  const promise = computeListDataActions(organizationId)
    .then((data) => {
      dataActionsCache.set(organizationId, { expiresAt: Date.now() + DATA_ACTIONS_CACHE_TTL_MS, data });
      return data;
    })
    .finally(() => {
      dataActionsInflight.delete(organizationId);
    });

  dataActionsInflight.set(organizationId, promise);
  return promise;
}

async function computeListDataActions(organizationId: string): Promise<{
  total: number;
  categories: DataActionCategorySummary[];
  actions: DataActionSummary[];
  summary: {
    executions: number | null;
    errorCount: number | null;
    averageDurationSeconds: number | null;
    percent95DurationSeconds: number | null;
    percent99DurationSeconds: number | null;
    errorPercent: number | null;
    errors429: number | null;
    errors5xx: number | null;
    metricsAvailable?: boolean;
    metricsForbidden?: boolean;
    metricsError?: string | null;
  };
  platformHealth: PlatformHealthSummary;
  oauthClients: OAuthClientSummary[];
  oauthError: string | null;
}> {
  const auth = await getGenesysAuth(organizationId);
  const inventoryStartedAt = Date.now();
  const allEntities: Record<string, unknown>[] = [];
  let pageNumber = 1;

  do {
    const body = await genesysRequest<{
      entities?: Record<string, unknown>[];
      pageCount?: number;
      total?: number;
    }>(organizationId, `/api/v2/integrations/actions?pageSize=100&pageNumber=${pageNumber}`);

    allEntities.push(...(body.entities ?? []));
    if (!body.pageCount || body.pageCount <= pageNumber) break;
    pageNumber++;
  } while (pageNumber <= 20);

  const end = new Date();
  const start = new Date(end);
  start.setHours(0, 0, 0, 0);
  const interval = `${start.toISOString()}/${end.toISOString()}`;

  let globalStats: { count: number; sum: number; p95?: number; p99?: number } | null = null;
  let metricsAvailable = false;
  let metricsForbidden = false;
  let metricsError: string | null = null;
  const actionDurationMap = new Map<string, { count: number; sum: number; p95?: number; p99?: number }>();
  const categoryDurationMap = new Map<string, { count: number; sum: number; p95?: number; p99?: number }>();
  const actionStatusMap = new Map<
    string,
    { executions: number; errors: number; errors429: number; errors5xx: number; statuses: Map<string, number> }
  >();

  try {
    const [globalRes, byActionRes, byStatusRes, byCategoryRes] = await Promise.all([
      queryActionAggregates(organizationId, interval),
      queryActionAggregates(organizationId, interval, ["actionId"]),
      queryActionAggregates(organizationId, interval, ["actionId", "responseStatus"]),
      queryActionAggregates(organizationId, interval, ["actionCategory"])
    ]);
    metricsAvailable = true;

    const firstStats = globalRes[0]?.data?.[0]?.metrics?.[0]?.stats;
    if (firstStats && typeof firstStats.count === "number") {
      globalStats = {
        count: firstStats.count,
        sum: firstStats.sum ?? 0,
        p95: firstStats.p95,
        p99: firstStats.p99
      };
    }

    for (const row of byActionRes) {
      const actionId = row.group?.actionId;
      const stats = row.data?.[0]?.metrics?.[0]?.stats;
      if (!actionId || !stats || typeof stats.count !== "number") continue;
      actionDurationMap.set(actionId, {
        count: stats.count,
        sum: stats.sum ?? 0,
        p95: stats.p95,
        p99: stats.p99
      });
    }

    for (const row of byCategoryRes) {
      const cat = row.group?.actionCategory;
      const stats = row.data?.[0]?.metrics?.[0]?.stats;
      if (!cat || !stats || typeof stats.count !== "number") continue;
      categoryDurationMap.set(cat, {
        count: stats.count,
        sum: stats.sum ?? 0,
        p95: stats.p95,
        p99: stats.p99
      });
    }

    for (const row of byStatusRes) {
      const actionId = row.group?.actionId;
      const status = row.group?.responseStatus ?? "error";
      const count = row.data?.[0]?.metrics?.[0]?.stats?.count ?? 0;
      if (!actionId || count <= 0) continue;

      const entry = actionStatusMap.get(actionId) ?? {
        executions: 0,
        errors: 0,
        errors429: 0,
        errors5xx: 0,
        statuses: new Map<string, number>()
      };
      entry.executions += count;
      if (!isSuccessStatus(status)) {
        entry.errors += count;
        entry.statuses.set(status, (entry.statuses.get(status) ?? 0) + count);
        const code = Number(status);
        if (code === 429) entry.errors429 += count;
        if (Number.isFinite(code) && code >= 500 && code < 600) entry.errors5xx += count;
      }
      actionStatusMap.set(actionId, entry);
    }
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 429)) {
      throw error;
    }
    if (error instanceof AppError && error.statusCode === 403) {
      metricsForbidden = true;
      metricsError = error.message;
    } else {
      metricsError = error instanceof Error ? error.message : "No se pudieron consultar las métricas de ejecución.";
    }
  }

  const categoryAgg = new Map<
    string,
    { count: number; executions: number; errors: number; errors429: number; errors5xx: number }
  >();

  let totalErrors = 0;
  let totalErrors429 = 0;
  let totalErrors5xx = 0;

  const actions: DataActionSummary[] = allEntities.map((entity) => {
    const id = String(entity.id ?? "");
    const category = typeof entity.category === "string" ? entity.category : "Sin categoría";
    const dur = actionDurationMap.get(id);
    const st = actionStatusMap.get(id);

    const executions = dur?.count ?? st?.executions ?? (metricsAvailable ? 0 : null);
    const errorCount = st ? st.errors : metricsAvailable ? 0 : null;
    const errors429 = st ? st.errors429 : metricsAvailable ? 0 : null;
    const errors5xx = st ? st.errors5xx : metricsAvailable ? 0 : null;

    if (st) {
      totalErrors += st.errors;
      totalErrors429 += st.errors429;
      totalErrors5xx += st.errors5xx;
    }

    const catEntry = categoryAgg.get(category) ?? {
      count: 0,
      executions: 0,
      errors: 0,
      errors429: 0,
      errors5xx: 0
    };
    catEntry.count += 1;
    catEntry.executions += executions ?? 0;
    catEntry.errors += errorCount ?? 0;
    catEntry.errors429 += errors429 ?? 0;
    catEntry.errors5xx += errors5xx ?? 0;
    categoryAgg.set(category, catEntry);

    const errorPercent =
      executions !== null && executions > 0 && errorCount !== null
        ? Number(((errorCount / executions) * 100).toFixed(1))
        : executions === 0
          ? 0
          : null;

    const successPercent = errorPercent !== null ? Number((100 - errorPercent).toFixed(1)) : null;

    const errorStatuses = st
      ? [...st.statuses.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([code, n]) => `${code} (${n})`)
      : [];

    return {
      id,
      name: typeof entity.name === "string" ? entity.name : "Sin nombre",
      category,
      integrationId: typeof entity.integrationId === "string" ? entity.integrationId : null,
      version: typeof entity.version === "number" ? entity.version : null,
      secure: entity.secure === true,
      successPercent,
      executions,
      errorCount,
      averageDurationSeconds: dur && dur.count > 0 ? toSeconds(dur.sum / dur.count) : null,
      percent95DurationSeconds: dur ? toSeconds(dur.p95) : null,
      percent99DurationSeconds: dur ? toSeconds(dur.p99) : null,
      errors429,
      errors5xx,
      errorPercent,
      errorStatuses
    };
  });

  const categories: DataActionCategorySummary[] = [...categoryAgg.entries()]
    .map(([name, cat]) => {
      const catDur = categoryDurationMap.get(name);
      const execs = catDur?.count ?? (metricsAvailable ? cat.executions : null);
      const errCount = metricsAvailable ? cat.errors : null;
      const errPct =
        execs !== null && execs > 0 && errCount !== null
          ? Number(((errCount / execs) * 100).toFixed(1))
          : execs === 0
            ? 0
            : null;
      return {
        name,
        count: cat.count,
        executions: execs,
        errorCount: errCount,
        averageDurationSeconds: catDur && catDur.count > 0 ? toSeconds(catDur.sum / catDur.count) : null,
        percent95DurationSeconds: catDur ? toSeconds(catDur.p95) : null,
        percent99DurationSeconds: catDur ? toSeconds(catDur.p99) : null,
        errorPercent: errPct,
        errors429: metricsAvailable ? cat.errors429 : null,
        errors5xx: metricsAvailable ? cat.errors5xx : null
      };
    })
    .sort((left, right) => (right.errorCount ?? 0) - (left.errorCount ?? 0) || (right.executions ?? 0) - (left.executions ?? 0) || right.count - left.count);

  const telemetry = getApiTelemetry(organizationId);
  const hasSamples = telemetry.requestsPerMinute > 0;
  const totalExecutions = globalStats?.count ?? (metricsAvailable ? 0 : null);
  const globalErrorPercent =
    totalExecutions !== null && totalExecutions > 0
      ? Number(((totalErrors / totalExecutions) * 100).toFixed(1))
      : totalExecutions === 0
        ? 0
        : null;

  const [oauthInventory] = await Promise.all([
    fetchOAuthSecurityInventory(organizationId)
  ]);

  return {
    total: allEntities.length,
    categories,
    actions,
    summary: {
      executions: totalExecutions,
      errorCount: globalStats ? totalErrors : metricsAvailable ? 0 : null,
      averageDurationSeconds:
        globalStats && globalStats.count > 0 ? toSeconds(globalStats.sum / globalStats.count) : null,
      percent95DurationSeconds: globalStats ? toSeconds(globalStats.p95) : null,
      percent99DurationSeconds: globalStats ? toSeconds(globalStats.p99) : null,
      errorPercent: globalErrorPercent,
      errors429: globalStats ? totalErrors429 : telemetry.errors429,
      errors5xx: globalStats ? totalErrors5xx : telemetry.errors5xx,
      metricsAvailable,
      metricsForbidden,
      metricsError
    },
    platformHealth: {
      region: auth.region,
      oauthStatus: "Operativo",
      oauthExpiresInSeconds: auth.expiresInSeconds,
      inventoryLatencyMs: Date.now() - inventoryStartedAt,
      http429: hasSamples ? telemetry.errors429 : null,
      http500: hasSamples ? telemetry.http500 : null,
      http502: hasSamples ? telemetry.http502 : null,
      http503: hasSamples ? telemetry.http503 : null,
      http504: hasSamples ? telemetry.http504 : null,
      timeoutCount: hasSamples ? telemetry.timeoutCount : null,
      p95LatencyMs: telemetry.p95LatencyMs,
      p99LatencyMs: telemetry.p99LatencyMs
    },
    oauthClients: oauthInventory.clients,
    oauthError: oauthInventory.error
  };
}
