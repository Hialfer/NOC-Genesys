import { AppError } from "../errors/app-error.js";
import { genesysRequest } from "./genesys-client.js";

export type RecordingJobAction = "ARCHIVE" | "DELETE" | "EXPORT";

export interface CreateRecordingJobInput {
  action: RecordingJobAction;
  startDate: string;
  endDate: string;
  includeScreenRecordings: boolean;
  queueId?: string;
}

export interface RecordingJobSummary {
  id: string;
  state: string;
  action: string;
  totalRecordings: number | null;
  totalProcessedRecordings: number | null;
  totalSkippedRecordings: number | null;
  totalFailedRecordings: number | null;
  dateCreated: string | null;
  dateModified: string | null;
  raw: Record<string, unknown>;
}

function mapJob(job: Record<string, unknown>): RecordingJobSummary {
  const query = job.recordingJobsQuery as Record<string, unknown> | undefined;
  const action =
    (typeof query?.action === "string" && query.action) ||
    (typeof job.action === "string" && job.action) ||
    "N/A";

  return {
    id: String(job.id ?? ""),
    state: String(job.state ?? "UNKNOWN"),
    action,
    totalRecordings: typeof job.totalRecordings === "number" ? job.totalRecordings : null,
    totalProcessedRecordings:
      typeof job.totalProcessedRecordings === "number" ? job.totalProcessedRecordings : null,
    totalSkippedRecordings:
      typeof job.totalSkippedRecordings === "number" ? job.totalSkippedRecordings : null,
    totalFailedRecordings:
      typeof job.totalFailedRecordings === "number" ? job.totalFailedRecordings : null,
    dateCreated: typeof job.dateCreated === "string" ? job.dateCreated : null,
    dateModified: typeof job.dateModified === "string" ? job.dateModified : null,
    raw: job
  };
}

export async function listRecordingJobs(
  organizationId: string,
  pageSize = 25
): Promise<RecordingJobSummary[]> {
  const res = await genesysRequest<{ entities?: Record<string, unknown>[] }>(
    organizationId,
    `/api/v2/recording/jobs?pageSize=${encodeURIComponent(String(pageSize))}&pageNumber=1`,
    { timeoutMs: 25_000 }
  );
  return (res.entities ?? []).map(mapJob);
}

export async function createRecordingJob(
  organizationId: string,
  input: CreateRecordingJobInput
): Promise<RecordingJobSummary> {
  if (!input.startDate || !input.endDate) {
    throw new AppError("startDate y endDate son requeridos (YYYY-MM-DD).", 400, "INVALID_INPUT");
  }
  const interval = `${input.startDate}T00:00:00.000Z/${input.endDate}T23:59:59.999Z`;
  const conversationQuery: Record<string, unknown> = {
    interval,
    order: "asc",
    orderBy: "conversationStart"
  };

  if (input.queueId?.trim()) {
    conversationQuery.segmentFilters = [
      {
        type: "and",
        predicates: [
          {
            type: "dimension",
            dimension: "queueId",
            operator: "matches",
            value: input.queueId.trim()
          }
        ]
      }
    ];
  }

  const payload = {
    action: input.action,
    actionDate: new Date().toISOString(),
    includeScreenRecordings: Boolean(input.includeScreenRecordings),
    conversationQuery
  };

  const created = await genesysRequest<Record<string, unknown>>(
    organizationId,
    "/api/v2/recording/jobs",
    { method: "POST", body: payload }
  );
  return mapJob(created);
}

export async function getRecordingJob(
  organizationId: string,
  jobId: string
): Promise<RecordingJobSummary> {
  const job = await genesysRequest<Record<string, unknown>>(
    organizationId,
    `/api/v2/recording/jobs/${encodeURIComponent(jobId)}`
  );
  return mapJob(job);
}

export async function executeRecordingJob(
  organizationId: string,
  jobId: string
): Promise<RecordingJobSummary> {
  const job = await genesysRequest<Record<string, unknown>>(
    organizationId,
    `/api/v2/recording/jobs/${encodeURIComponent(jobId)}`,
    { method: "PUT", body: { state: "PROCESSING" } }
  );
  return mapJob(job);
}

export async function cancelRecordingJob(
  organizationId: string,
  jobId: string
): Promise<Record<string, unknown>> {
  return genesysRequest<Record<string, unknown>>(
    organizationId,
    `/api/v2/recording/jobs/${encodeURIComponent(jobId)}`,
    { method: "DELETE" }
  );
}

export async function getFailedRecordings(
  organizationId: string,
  jobId: string
): Promise<Record<string, unknown>> {
  return genesysRequest<Record<string, unknown>>(
    organizationId,
    `/api/v2/recording/jobs/${encodeURIComponent(jobId)}/failedrecordings?pageSize=25&pageNumber=1`,
    { timeoutMs: 35_000 }
  );
}

export interface StorageUsageSummary {
  available: boolean;
  startDate: string;
  endDate: string;
  reportStatus: string | null;
  usedGb: number | null;
  limitGb: number | null;
  percentUsed: number | null;
  totalConversations?: number;
  totalRecordings?: number;
  byMedia?: Record<string, { count: number; mb: number }>;
  severity: "Operativo" | "Advertencia" | "Crítica" | "Sin datos";
  message: string | null;
}

const BITRATE_KB_PER_SEC: Record<string, number> = {
  audio: 8, // ~64 kbps
  screen: 62.5 // ~500 kbps
};

export async function getStorageUsage(
  organizationId: string,
  customStartDate?: string,
  customEndDate?: string
): Promise<StorageUsageSummary> {
  const fallbackEnd = customEndDate || new Date().toISOString().slice(0, 10);
  const fallbackStart =
    customStartDate || new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);

  try {
    const res = await genesysRequest<{
      billingPeriodStartDate?: string;
      billingPeriodEndDate?: string;
      rampPeriodStartingTimestamp?: string;
      usages?: Array<{
        name?: string;
        grouping?: string;
        unitOfMeasureType?: string;
        usageQuantity?: string | number;
        prepayQuantity?: string | number;
        includedQuantity?: string | number;
      }>;
    }>(organizationId, "/api/v2/billing/subscriptionoverview", {
      timeoutMs: 15_000,
      allowStatuses: [403, 404]
    });

    let startDate = fallbackStart;
    let endDate = fallbackEnd;
    if (res.billingPeriodStartDate && res.billingPeriodEndDate) {
      startDate = res.billingPeriodStartDate.slice(0, 10);
      endDate = res.billingPeriodEndDate.slice(0, 10);
    } else if (res.rampPeriodStartingTimestamp) {
      const rampDate = new Date(res.rampPeriodStartingTimestamp);
      if (!Number.isNaN(rampDate.getTime())) {
        const cutoffDay = rampDate.getUTCDate();
        const now = new Date();
        const y = now.getUTCFullYear();
        const m = now.getUTCMonth();
        const d = now.getUTCDate();
        const offset = d >= cutoffDay ? 0 : -1;
        const pStart = new Date(Date.UTC(y, m + offset, cutoffDay));
        const pEnd = new Date(Date.UTC(y, m + offset + 1, cutoffDay - 1));
        startDate = pStart.toISOString().slice(0, 10);
        endDate = pEnd.toISOString().slice(0, 10);
      }
    }

    if (!res.usages) {
      return {
        available: false,
        startDate,
        endDate,
        reportStatus: null,
        usedGb: null,
        limitGb: null,
        percentUsed: null,
        severity: "Sin datos",
        message: "Sin permisos (billing:subscription:view) para consultar /api/v2/billing/subscriptionoverview."
      };
    }

    const mainStorage = res.usages.find(
      (u) =>
        (u.grouping ?? "").toLowerCase() === "storage" ||
        (u.name ?? "").toLowerCase() === "genesys cloud data storage"
    );

    const usedGb = mainStorage ? Number(mainStorage.usageQuantity) : NaN;
    const limitGb = mainStorage ? Number(mainStorage.prepayQuantity ?? mainStorage.includedQuantity) : NaN;

    if (!Number.isFinite(usedGb)) {
      return {
        available: false,
        startDate,
        endDate,
        reportStatus: "Complete",
        usedGb: null,
        limitGb: null,
        percentUsed: null,
        severity: "Sin datos",
        message: "La organización no reporta métricas de Data Storage en subscriptionoverview."
      };
    }

    const validLimit = Number.isFinite(limitGb) && limitGb > 0 ? Math.round(limitGb * 100) / 100 : null;
    const roundedUsed = Math.round(usedGb * 100) / 100;
    const percentUsed =
      validLimit !== null ? Math.min(100, Math.round((roundedUsed / validLimit) * 1000) / 10) : null;

    const byMedia: Record<string, { count: number; mb: number }> = {};
    for (const u of res.usages) {
      if ((u.grouping ?? "").toLowerCase() === "storage-category" && u.name) {
        const gb = Number(u.usageQuantity);
        if (Number.isFinite(gb) && gb > 0) {
          byMedia[u.name] = { count: 1, mb: Math.round(gb * 1024 * 100) / 100 };
        }
      }
    }

    const severity: StorageUsageSummary["severity"] =
      percentUsed === null
        ? "Operativo"
        : percentUsed >= 90
          ? "Crítica"
          : percentUsed >= 80
            ? "Advertencia"
            : "Operativo";

    return {
      available: true,
      startDate,
      endDate,
      reportStatus: "Complete",
      usedGb: roundedUsed,
      limitGb: validLimit,
      percentUsed,
      byMedia,
      severity,
      message: null
    };
  } catch {
    return {
      available: false,
      startDate: fallbackStart,
      endDate: fallbackEnd,
      reportStatus: null,
      usedGb: null,
      limitGb: null,
      percentUsed: null,
      severity: "Sin datos",
      message: "No se pudo consultar /api/v2/billing/subscriptionoverview en Genesys Cloud."
    };
  }
}
