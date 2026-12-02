import { AppError } from "../errors/app-error.js";
import { genesysRequest } from "./genesys-client.js";

export interface RecentChange {
  id: string;
  time: string | null;
  category: "Architect" | "Call Route" | "Data Table" | "Trunk" | "Edge" | "OAuth" | "Otro";
  action: string;
  detail: string;
}

export interface RecentChangesResult {
  available: boolean;
  changes: RecentChange[];
  error: string | null;
}

interface AuditCacheEntry {
  expiresAt: number;
  data: RecentChangesResult;
}

const AUDIT_CACHE_TTL_MS = 3 * 60_000;
const auditCache = new Map<string, AuditCacheEntry>();
const inFlightAudits = new Map<string, Promise<RecentChangesResult>>();

export async function getRecentChanges(organizationId: string): Promise<RecentChangesResult> {
  const cached = auditCache.get(organizationId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const existing = inFlightAudits.get(organizationId);
  if (existing) return existing;

  const task = (async () => {
    const started = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const finished = new Date().toISOString();

    type AuditEntityRecord = {
      id?: string;
      transactionId?: string;
      eventDate?: string;
      date?: string;
      dateCreated?: string;
      timestamp?: string;
      action?: string;
      serviceName?: string;
      entityType?: string;
      entityName?: string;
      name?: string;
      entity?: string | { id?: string; name?: string; selfUri?: string };
    };

    try {
      const response = await genesysRequest<{ entities?: AuditEntityRecord[] }>(
        organizationId,
        "/api/v2/audits/query/realtime",
        {
          method: "POST",
          body: { interval: `${started}/${finished}`, pageSize: 50 }
        }
      );

      const records = response.entities ?? [];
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
                      : "Otro";

        const timeValue = record.eventDate ?? record.date ?? record.dateCreated ?? record.timestamp ?? null;
        const entityObjName =
          record.entity && typeof record.entity === "object" ? record.entity.name : undefined;
        const detail =
          (typeof record.entityName === "string" && record.entityName.trim()) ||
          (typeof entityObjName === "string" && entityObjName.trim()) ||
          (typeof record.name === "string" && record.name.trim()) ||
          (typeof record.entity === "string" && record.entity.trim()) ||
          [record.serviceName, record.entityType].filter(Boolean).join(" · ") ||
          "Detalle no disponible";

        return {
          id: String(record.id ?? record.transactionId ?? `audit-${index}`),
          time:
            typeof timeValue === "string" && !Number.isNaN(Date.parse(timeValue))
              ? timeValue
              : null,
          category,
          action: typeof record.action === "string" && record.action ? record.action : "Sin acción reportada",
          detail
        };
      });

      const result = { available: true, changes: mapped, error: null };
      auditCache.set(organizationId, { expiresAt: Date.now() + AUDIT_CACHE_TTL_MS, data: result });
      return result;
    } catch (error) {
      const result = {
        available: false,
        changes: [],
        error: error instanceof AppError ? error.message : "No se pudo consultar la auditoría de Genesys Cloud."
      };
      const ttl = error instanceof AppError && error.statusCode === 429 ? 15_000 : 60_000;
      auditCache.set(organizationId, { expiresAt: Date.now() + ttl, data: result });
      return result;
    }
  })().finally(() => {
    if (inFlightAudits.get(organizationId) === task) {
      inFlightAudits.delete(organizationId);
    }
  });

  inFlightAudits.set(organizationId, task);
  return task;
}
