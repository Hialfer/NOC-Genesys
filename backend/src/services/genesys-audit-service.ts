import { AppError } from "../errors/app-error.js";
import { genesysRequest } from "./genesys-client.js";

export interface RecentChange {
  id: string;
  time: string;
  category: "Architect" | "Call Route" | "Data Table" | "Trunk" | "Edge" | "OAuth";
  action: string;
  detail: string;
}

interface AuditCacheEntry {
  expiresAt: number;
  data: RecentChange[];
}

const AUDIT_CACHE_TTL_MS = 3 * 60_000;
const auditCache = new Map<string, AuditCacheEntry>();
const inFlightAudits = new Map<string, Promise<RecentChange[]>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function getRecentChanges(organizationId: string): Promise<RecentChange[]> {
  const cached = auditCache.get(organizationId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const existing = inFlightAudits.get(organizationId);
  if (existing) return existing;

  const task = (async () => {
    const started = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const finished = new Date().toISOString();

    let job: { id?: string; state?: string };
    try {
      job = await genesysRequest<{ id?: string; state?: string }>(
        organizationId,
        "/api/v2/audits/query",
        {
          method: "POST",
          body: { interval: `${started}/${finished}`, pageSize: 100 }
        }
      );
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 403) {
        auditCache.set(organizationId, { expiresAt: Date.now() + AUDIT_CACHE_TTL_MS, data: [] });
        throw error;
      }
      throw error;
    }

    if (!job.id) {
      auditCache.set(organizationId, { expiresAt: Date.now() + 60_000, data: [] });
      return [];
    }

    for (let attempt = 0; attempt < 4; attempt++) {
      await sleep(attempt === 0 ? 400 : 800);
      try {
        const status = await genesysRequest<{
          state?: string;
          id?: string;
          entities?: Array<Record<string, unknown>>;
          results?: Array<Record<string, unknown>>;
        }>(organizationId, `/api/v2/audits/query/${encodeURIComponent(job.id)}`);

        if (status.state !== "Complete") continue;
        const records = status.entities ?? status.results ?? [];

        const mapped = records.slice(0, 50).map((record, index) => {
          const text = JSON.stringify(record).toLocaleLowerCase();
          const category: RecentChange["category"] =
            text.includes("architect") || text.includes("flow")
              ? "Architect"
              : text.includes("route") || text.includes("did")
                ? "Call Route"
                : text.includes("datatable") || text.includes("data table")
                  ? "Data Table"
                  : text.includes("trunk")
                    ? "Trunk"
                    : text.includes("edge")
                      ? "Edge"
                      : text.includes("oauth") || text.includes("client")
                        ? "OAuth"
                        : "Trunk";

          const timeValue = record.date ?? record.dateCreated ?? record.timestamp ?? finished;
          return {
            id: String(record.id ?? record.transactionId ?? `${job.id}-${index}`),
            time: typeof timeValue === "string" ? timeValue : finished,
            category,
            action: typeof record.action === "string" ? record.action : "Modificación",
            detail:
              typeof record.entityName === "string"
                ? record.entityName
                : typeof record.name === "string"
                  ? record.name
                  : typeof record.entity === "string"
                    ? record.entity
                    : "Cambio crítico registrado en Genesys Cloud"
          };
        });

        auditCache.set(organizationId, {
          expiresAt: Date.now() + AUDIT_CACHE_TTL_MS,
          data: mapped
        });
        return mapped;
      } catch {
        // Reintenta el siguiente ciclo de polling del job
      }
    }

    auditCache.set(organizationId, { expiresAt: Date.now() + 60_000, data: [] });
    return [];
  })().finally(() => {
    if (inFlightAudits.get(organizationId) === task) {
      inFlightAudits.delete(organizationId);
    }
  });

  inFlightAudits.set(organizationId, task);
  return task;
}
