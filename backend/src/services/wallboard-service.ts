import { AppError } from "../errors/app-error.js";
import type { MonitoringSnapshot, ServiceStatus } from "../types/monitoring.js";
import { getMonitoringSnapshot } from "./monitoring-service.js";
import { listOrganizations } from "./organization-service.js";

export interface WallboardQueueSummary {
  name: string;
  waiting: number;
  longestWaitingSeconds: number;
  slaPercent: number | null;
  availableAgents: number;
  interactingAgents: number;
}

export interface WallboardCard {
  organizationId: string;
  organizationName: string;
  region: string;
  ambiente: string;
  overallStatus: ServiceStatus;
  generatedAt: string | null;
  availability: MonitoringSnapshot["availability"];
  slaPercent: number | null;
  slaNumerator: number;
  slaDenominator: number;
  waitingInteractions: number;
  maxWaitSeconds: number;
  averageAnswerSeconds: number | null;
  averageHandleSeconds: number | null;
  interactingCalls: number;
  offeredCalls: number;
  answeredCalls: number;
  abandonedCalls: number;
  inboundCalls: number;
  outboundCalls: number;
  inboundRealTimeCalls: number | null;
  outboundRealTimeCalls: number | null;
  agents: {
    available: number;
    onCall: number;
    onBreak: number;
    acw: number;
    onQueue: number;
    offQueue: number;
    interactingOffline: number;
    notResponding?: number;
  };
  mosAverage: number | null;
  latencyMs: number | null;
  packetLossPercent: number | null;
  telephonyDataSource: MonitoringSnapshot["telephony"]["dataSource"];
  trunksTotal: number;
  trunksOperative: number;
  edgesTotal: number;
  edgesOperative: number;
  errors429: number;
  errors5xx: number;
  apiTelemetryWindowStartedAt: string;
  alertsCount: number;
  criticalAlertsCount: number;
  alerts: MonitoringSnapshot["alerts"];
  topQueues: WallboardQueueSummary[];
  error?: string;
}

const WALLBOARD_TTL_MS = 15_000;
const WALLBOARD_CONCURRENCY = 4;

let cache: { expiresAt: number; cards: WallboardCard[] } | null = null;
let inFlight: Promise<WallboardCard[]> | null = null;

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      const item = items[idx];
      if (item !== undefined) {
        results[idx] = await worker(item);
      }
    }
  });
  await Promise.all(runners);
  return results;
}

function statusRank(status: ServiceStatus): number {
  if (status === "Crítico") return 0;
  if (status === "Sin datos") return 1;
  if (status === "Degradado") return 2;
  return 3;
}

export async function getWallboardCards(force = false): Promise<{ cards: WallboardCard[]; cached: boolean }> {
  if (!force && cache && cache.expiresAt > Date.now()) {
    return { cards: cache.cards, cached: true };
  }

  if (inFlight) {
    const cards = await inFlight;
    return { cards, cached: false };
  }

  inFlight = (async () => {
    const organizations = await listOrganizations({});
    const cards = await mapWithConcurrency(organizations, WALLBOARD_CONCURRENCY, async (organization) => {
      try {
        const snapshot = await getMonitoringSnapshot(organization.id, { force });
        const topQueues = [...snapshot.criticalQueues]
          .sort((a, b) => b.waiting - a.waiting || (a.slaPercent ?? 101) - (b.slaPercent ?? 101))
          .slice(0, 3)
          .map((q) => ({
            name: q.name,
            waiting: q.waiting,
            longestWaitingSeconds: q.longestWaitingSeconds,
            slaPercent: q.slaPercent,
            availableAgents: q.availableAgents,
            interactingAgents: q.interactingAgents
          }));

        const externalTrunks = snapshot.telephony.sipTrunks.filter((t) => t.trunkType === "EXTERNAL");

        return {
          organizationId: organization.id,
          organizationName: organization.nombre,
          region: organization.region,
          ambiente: organization.ambiente,
          overallStatus: snapshot.overallStatus,
          generatedAt: snapshot.generatedAt,
          availability: snapshot.availability,
          slaPercent: snapshot.summary.slaPercent,
          slaNumerator: snapshot.summary.slaNumerator,
          slaDenominator: snapshot.summary.slaDenominator,
          waitingInteractions: snapshot.summary.waitingInteractions,
          maxWaitSeconds: snapshot.summary.maxWaitSeconds,
          averageAnswerSeconds: snapshot.summary.averageAnswerSeconds,
          averageHandleSeconds: snapshot.summary.averageHandleSeconds,
          interactingCalls: snapshot.summary.interactingCalls,
          offeredCalls: snapshot.summary.offeredCalls,
          answeredCalls: snapshot.summary.answeredCalls,
          abandonedCalls: snapshot.summary.abandonedCalls,
          inboundCalls: snapshot.summary.inboundCalls,
          outboundCalls: snapshot.summary.outboundCalls,
          inboundRealTimeCalls: snapshot.summary.inboundRealTimeCalls,
          outboundRealTimeCalls: snapshot.summary.outboundRealTimeCalls,
          agents: snapshot.summary.agents,
          mosAverage: snapshot.telephony.mosAverage,
          latencyMs: snapshot.telephony.latencyMs,
          packetLossPercent: snapshot.telephony.packetLossPercent,
          telephonyDataSource: snapshot.telephony.dataSource,
          trunksTotal: externalTrunks.length,
          trunksOperative: externalTrunks.filter((t) => t.status === "Operativo").length,
          edgesTotal: snapshot.telephony.edges.length,
          edgesOperative: snapshot.telephony.edges.filter((e) => e.status === "Operativo").length,
          errors429: snapshot.integrations.rateLimits.errors429,
          errors5xx: snapshot.integrations.rateLimits.errors5xx,
          apiTelemetryWindowStartedAt: snapshot.integrations.rateLimits.windowStartedAt,
          alertsCount: snapshot.alerts.length,
          criticalAlertsCount: snapshot.alerts.filter((a) => a.severity === "Crítica").length,
          alerts: snapshot.alerts,
          topQueues
        } satisfies WallboardCard;
      } catch (error) {
        return {
          organizationId: organization.id,
          organizationName: organization.nombre,
          region: organization.region,
          ambiente: organization.ambiente,
          overallStatus: "Sin datos" as const,
          generatedAt: null,
          availability: {
            analytics: false,
            queueObservations: false,
            realTimeCalls: false,
            voiceQuality: false,
            agents: false,
            trunks: false,
            edges: false,
            alerts: false,
            recentChanges: false,
            realTimeSampleSize: 0,
            realTimeSampleTotal: 0,
            realTimeSampleTruncated: false
          },
          slaPercent: null,
          slaNumerator: 0,
          slaDenominator: 0,
          waitingInteractions: 0,
          maxWaitSeconds: 0,
          averageAnswerSeconds: 0,
          averageHandleSeconds: 0,
          interactingCalls: 0,
          offeredCalls: 0,
          answeredCalls: 0,
          abandonedCalls: 0,
          inboundCalls: 0,
          outboundCalls: 0,
          inboundRealTimeCalls: null,
          outboundRealTimeCalls: null,
          agents: {
            available: 0,
            onCall: 0,
            onBreak: 0,
            acw: 0,
            onQueue: 0,
            offQueue: 0,
            interactingOffline: 0,
            notResponding: 0
          },
          mosAverage: null,
          latencyMs: null,
          packetLossPercent: null,
          telephonyDataSource: "Sin datos" as const,
          trunksTotal: 0,
          trunksOperative: 0,
          edgesTotal: 0,
          edgesOperative: 0,
          errors429: 0,
          errors5xx: 0,
          apiTelemetryWindowStartedAt: new Date().toISOString(),
          alertsCount: 0,
          criticalAlertsCount: 0,
          alerts: [],
          topQueues: [],
          error: error instanceof AppError ? error.message : "Datos no disponibles"
        } satisfies WallboardCard;
      }
    });

    cards.sort(
      (left, right) =>
        statusRank(left.overallStatus) - statusRank(right.overallStatus) ||
        right.alertsCount - left.alertsCount ||
        left.organizationName.localeCompare(right.organizationName)
    );

    cache = { expiresAt: Date.now() + WALLBOARD_TTL_MS, cards };
    return cards;
  })().finally(() => {
    inFlight = null;
  });

  const cards = await inFlight;
  return { cards, cached: false };
}
