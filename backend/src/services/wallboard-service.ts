import { AppError } from "../errors/app-error.js";
import type { MonitoringSnapshot, ServiceStatus } from "../types/monitoring.js";
import { getMonitoringSnapshot } from "./monitoring-service.js";
import { listOrganizations } from "./organization-service.js";

export interface WallboardCard {
  organizationId: string;
  organizationName: string;
  region: string;
  ambiente: string;
  overallStatus: ServiceStatus;
  slaPercent: number | null;
  waitingInteractions: number;
  alertsCount: number;
  alerts: MonitoringSnapshot["alerts"];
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
        const snapshot = await getMonitoringSnapshot(organization.id);
        return {
          organizationId: organization.id,
          organizationName: organization.nombre,
          region: organization.region,
          ambiente: organization.ambiente,
          overallStatus: snapshot.overallStatus,
          slaPercent: snapshot.summary.slaPercent,
          waitingInteractions: snapshot.summary.waitingInteractions,
          alertsCount: snapshot.alerts.length,
          alerts: snapshot.alerts
        } satisfies WallboardCard;
      } catch (error) {
        return {
          organizationId: organization.id,
          organizationName: organization.nombre,
          region: organization.region,
          ambiente: organization.ambiente,
          overallStatus: "Sin datos" as const,
          slaPercent: null,
          waitingInteractions: 0,
          alertsCount: 0,
          alerts: [],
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
