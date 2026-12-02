/**
 * Telemetría interna de las llamadas a la API de Genesys Cloud.
 * Registra latencia, percentiles, conteos por minuto y errores HTTP/timeout reales.
 */

interface OrgMetrics {
  windowStartedAt: number;
  requestsInWindow: number;
  successfulRequestsInWindow: number;
  errors429InWindow: number;
  errors500InWindow: number;
  errors502InWindow: number;
  errors503InWindow: number;
  errors504InWindow: number;
  timeoutsInWindow: number;
  latencySamples: number[];
}

const WINDOW_MS = 60_000;
const MAX_SAMPLES = 200;

const store = new Map<string, OrgMetrics>();

function getOrInit(organizationId: string): OrgMetrics {
  const now = Date.now();
  const existing = store.get(organizationId);
  if (existing && now - existing.windowStartedAt < WINDOW_MS) {
    return existing;
  }
  const fresh: OrgMetrics = {
    windowStartedAt: now,
    requestsInWindow: 0,
    successfulRequestsInWindow: 0,
    errors429InWindow: 0,
    errors500InWindow: 0,
    errors502InWindow: 0,
    errors503InWindow: 0,
    errors504InWindow: 0,
    timeoutsInWindow: 0,
    latencySamples: []
  };
  store.set(organizationId, fresh);
  return fresh;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? null;
}

/** Registra una llamada completada o timeout hacia Genesys Cloud. */
export function recordCall(
  organizationId: string,
  latencyMs: number,
  statusCode: number,
  timedOut = false
): void {
  const m = getOrInit(organizationId);
  m.requestsInWindow++;
  if (!timedOut && statusCode >= 200 && statusCode < 300) {
    m.successfulRequestsInWindow++;
  }
  if (timedOut) m.timeoutsInWindow++;
  if (statusCode === 429) m.errors429InWindow++;
  else if (statusCode === 502) m.errors502InWindow++;
  else if (statusCode === 503) m.errors503InWindow++;
  else if (statusCode === 504) m.errors504InWindow++;
  else if (statusCode >= 500) m.errors500InWindow++;

  if (latencyMs >= 0) {
    m.latencySamples.push(latencyMs);
    if (m.latencySamples.length > MAX_SAMPLES) m.latencySamples.shift();
  }
}

export interface ApiTelemetrySnapshot {
  requestsPerMinute: number;
  limitPerMinute: number | null;
  errors429: number;
  errors5xx: number;
  http500: number;
  http502: number;
  http503: number;
  http504: number;
  timeoutCount: number;
  windowStartedAt: string;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
  successPercent: number | null;
}

export function getSnapshot(organizationId: string): ApiTelemetrySnapshot {
  const m = store.get(organizationId);
  if (!m) {
    return {
      requestsPerMinute: 0,
      limitPerMinute: null,
      errors429: 0,
      errors5xx: 0,
      http500: 0,
      http502: 0,
      http503: 0,
      http504: 0,
      timeoutCount: 0,
      windowStartedAt: new Date().toISOString(),
      avgLatencyMs: null,
      p95LatencyMs: null,
      p99LatencyMs: null,
      successPercent: null
    };
  }

  const avg =
    m.latencySamples.length > 0
      ? Math.round(m.latencySamples.reduce((a, b) => a + b, 0) / m.latencySamples.length)
      : null;

  const sorted = [...m.latencySamples].sort((a, b) => a - b);
  const p95LatencyMs = percentile(sorted, 95);
  const p99LatencyMs = percentile(sorted, 99);

  const errors5xx =
    m.errors500InWindow + m.errors502InWindow + m.errors503InWindow + m.errors504InWindow;
  const successPercent =
    m.requestsInWindow > 0
      ? Number(((m.successfulRequestsInWindow / m.requestsInWindow) * 100).toFixed(1))
      : null;

  return {
    requestsPerMinute: m.requestsInWindow,
    limitPerMinute: null,
    errors429: m.errors429InWindow,
    errors5xx,
    http500: m.errors500InWindow,
    http502: m.errors502InWindow,
    http503: m.errors503InWindow,
    http504: m.errors504InWindow,
    timeoutCount: m.timeoutsInWindow,
    windowStartedAt: new Date(m.windowStartedAt).toISOString(),
    avgLatencyMs: avg,
    p95LatencyMs,
    p99LatencyMs,
    successPercent
  };
}
