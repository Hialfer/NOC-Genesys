import type {
  AuditQueryResult,
  CertificateAuthority,
  ConversationDiagnosis,
  DataActionsData,
  FlowBlueprintResult,
  FlowContainmentSummary,
  FlowListResult,
  MonitoringSnapshot,
  Organization,
  SrtpCipherTrunk,
  TelephonyDiagnosticsResult,
  WallboardCard
} from "./types";

interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

let memoryApiToken = "";

export function setApiToken(token: string): void {
  memoryApiToken = token.trim();
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function getApiToken(): string {
  return memoryApiToken;
}

async function request<T>(url: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  const headers: Record<string, string> = {};
  if (memoryApiToken) {
    headers.Authorization = `Bearer ${memoryApiToken}`;
  }

  try {
    response = await fetch(url, { headers, signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new Error("No se pudo conectar con el backend. Verifica que la API esté iniciada.");
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(body.error?.message ?? `La solicitud falló (HTTP ${response.status}).`);
  }
  return response.json() as Promise<T>;
}

export async function fetchOrganizations(signal?: AbortSignal): Promise<Organization[]> {
  const result = await request<{ data: Organization[] }>("/api/organizaciones", signal);
  return result.data;
}

export async function fetchWallboard(force = false, signal?: AbortSignal): Promise<WallboardCard[]> {
  const result = await request<{ data: WallboardCard[] }>(
    `/api/wallboard${force ? "?force=1" : ""}`,
    signal
  );
  return result.data;
}

export async function fetchMonitoring(
  organizationId: string,
  force = false,
  signal?: AbortSignal
): Promise<MonitoringSnapshot> {
  const result = await request<{ data: MonitoringSnapshot }>(
    `/api/organizaciones/${encodeURIComponent(organizationId)}/monitoreo${force ? "?force=1" : ""}`,
    signal
  );
  return result.data;
}

export async function checkHealth(signal?: AbortSignal): Promise<boolean> {
  const result = await request<{ status: string }>("/api/health", signal);
  return result.status === "ok";
}

export async function fetchSrtpCipherTrunks(
  organizationId: string,
  signal?: AbortSignal
): Promise<SrtpCipherTrunk[]> {
  const result = await request<{ data: SrtpCipherTrunk[] }>(
    `/api/trunks/srtp-ciphers?organizationId=${encodeURIComponent(organizationId)}`,
    signal
  );
  return result.data;
}

export async function fetchCertificateAuthorities(
  organizationId: string,
  signal?: AbortSignal
): Promise<CertificateAuthority[]> {
  const result = await request<{ data: CertificateAuthority[] }>(
    `/api/certificates?organizationId=${encodeURIComponent(organizationId)}`,
    signal
  );
  return result.data;
}

export async function fetchDataActions(
  organizationId: string,
  signal?: AbortSignal
): Promise<DataActionsData> {
  const result = await request<{ data: DataActionsData }>(
    `/api/data-actions?organizationId=${encodeURIComponent(organizationId)}`,
    signal
  );
  return result.data;
}

export async function fetchFlowContainment(
  organizationId: string,
  signal?: AbortSignal
): Promise<FlowContainmentSummary> {
  const result = await request<{ data: FlowContainmentSummary }>(
    `/api/flow-containment?organizationId=${encodeURIComponent(organizationId)}`,
    signal
  );
  return result.data;
}

export async function fetchOrganizationFlows(
  organizationId: string,
  signal?: AbortSignal
): Promise<FlowListResult> {
  const result = await request<{ data: FlowListResult }>(
    `/api/flows?organizationId=${encodeURIComponent(organizationId)}`,
    signal
  );
  return result.data;
}

export async function fetchFlowBlueprint(
  organizationId: string,
  flowId: string,
  signal?: AbortSignal
): Promise<FlowBlueprintResult> {
  const result = await request<{ data: FlowBlueprintResult }>(
    `/api/flows/${encodeURIComponent(flowId)}/blueprint?organizationId=${encodeURIComponent(organizationId)}`,
    signal
  );
  return result.data;
}

export async function diagnoseConversation(
  organizationId: string,
  conversationId: string,
  signal?: AbortSignal
): Promise<ConversationDiagnosis> {
  const result = await request<{ data: ConversationDiagnosis }>(
    `/api/organizaciones/${encodeURIComponent(organizationId)}/diagnostico?conversationId=${encodeURIComponent(conversationId)}`,
    signal
  );
  return result.data;
}

export async function fetchOrganizationAudit(
  organizationId: string,
  options?: { startDate?: string; endDate?: string; pageSize?: number },
  signal?: AbortSignal
): Promise<AuditQueryResult> {
  const params = new URLSearchParams({ organizationId });
  if (options?.startDate) params.set("startDate", options.startDate);
  if (options?.endDate) params.set("endDate", options.endDate);
  if (options?.pageSize) params.set("pageSize", String(options.pageSize));

  const result = await request<{ data: AuditQueryResult }>(`/api/audit?${params.toString()}`, signal);
  return result.data;
}

export async function fetchTelephonyDiagnostics(
  organizationId: string,
  options?: { windowHours?: number; force?: boolean },
  signal?: AbortSignal
): Promise<TelephonyDiagnosticsResult> {
  const params = new URLSearchParams({ organizationId });
  if (options?.windowHours) params.set("windowHours", String(options.windowHours));
  if (options?.force) params.set("force", "1");

  const result = await request<{ data: TelephonyDiagnosticsResult }>(
    `/api/telephony-diagnostics?${params.toString()}`,
    signal
  );
  return result.data;
}


export type ExternalProviderStatus = "operational" | "degraded" | "outage" | "maintenance" | "unknown";

export interface ExternalComponentStatus {
  name: string;
  status: ExternalProviderStatus;
  rawStatus: string;
  description?: string;
}

export interface ExternalIncidentReport {
  title: string;
  body: string;
  updatedAt: string | null;
}

export interface ExternalProviderSummary {
  id: "meta" | "genesys" | "aws";
  name: string;
  region: string;
  status: ExternalProviderStatus;
  statusLabel: string;
  description: string;
  components: ExternalComponentStatus[];
  latestReport: ExternalIncidentReport | null;
  sourceUrl: string;
  checkedAt: string;
}

export interface ExternalStatusResponse {
  meta: ExternalProviderSummary;
  genesys: ExternalProviderSummary;
  aws: ExternalProviderSummary;
  checkedAt: string;
}

export async function fetchExternalStatus(
  forceRefresh = false,
  signal?: AbortSignal
): Promise<ExternalStatusResponse> {
  const query = forceRefresh ? "?refresh=true" : "";
  return request<ExternalStatusResponse>(`/api/external-status${query}`, signal);
}


export interface ScheduleRef {
  id: string;
  name?: string;
}

export interface GenesysSchedule {
  id: string;
  name: string;
  description?: string;
  start: string;
  end: string;
  rrule?: string;
  version?: number;
}

export interface GenesysScheduleGroup {
  id: string;
  name: string;
  description?: string;
  timeZone: string;
  openSchedules: ScheduleRef[];
  closedSchedules: ScheduleRef[];
  holidaySchedules: ScheduleRef[];
  version?: number;
}

export interface GenesysQueueSummary {
  id: string;
  name: string;
  memberCount?: number;
}

export interface ScheduleAutomationJob {
  id: string;
  organizationId: string;
  targetType: "schedule" | "scheduleGroup";
  targetId: string;
  targetName: string;
  runAt: string;
  description: string;
  payload: Record<string, unknown>;
  status: "pending" | "executed" | "failed" | "cancelled";
  error?: string;
  createdAt: string;
}

export interface SchedulesOverviewResult {
  available: boolean;
  permissionError?: string;
  requiredPermissions: string[];
  scheduleGroups: GenesysScheduleGroup[];
  schedules: GenesysSchedule[];
  queues: GenesysQueueSummary[];
  automations: ScheduleAutomationJob[];
}

export async function fetchSchedulesOverview(
  orgId: string,
  signal?: AbortSignal
): Promise<SchedulesOverviewResult> {
  return request<SchedulesOverviewResult>(
    `/api/schedules?orgId=${encodeURIComponent(orgId)}`,
    signal
  );
}

async function mutateJson<T>(url: string, method: "POST" | "PUT" | "DELETE", body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (memoryApiToken) headers.Authorization = `Bearer ${memoryApiToken}`;
  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(errBody.error?.message || `Error HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function createSchedule(
  orgId: string,
  payload: { name: string; start: string; end: string; rrule?: string; description?: string }
): Promise<GenesysSchedule> {
  return mutateJson<GenesysSchedule>("/api/schedules", "POST", { orgId, ...payload });
}

export async function updateSchedule(
  orgId: string,
  scheduleId: string,
  payload: { name: string; start: string; end: string; rrule?: string; description?: string; version?: number }
): Promise<GenesysSchedule> {
  return mutateJson<GenesysSchedule>(
    `/api/schedules/${encodeURIComponent(scheduleId)}`,
    "PUT",
    { orgId, ...payload }
  );
}

export async function deleteSchedule(
  orgId: string,
  scheduleId: string
): Promise<{ deleted: boolean }> {
  return mutateJson<{ deleted: boolean }>(
    `/api/schedules/${encodeURIComponent(scheduleId)}?orgId=${encodeURIComponent(orgId)}`,
    "DELETE"
  );
}

export async function updateScheduleGroup(
  orgId: string,
  scheduleGroupId: string,
  payload: {
    name: string;
    timeZone: string;
    openSchedules: ScheduleRef[];
    closedSchedules: ScheduleRef[];
    holidaySchedules: ScheduleRef[];
    description?: string;
    version?: number;
  }
): Promise<GenesysScheduleGroup> {
  return mutateJson<GenesysScheduleGroup>(
    `/api/schedule-groups/${encodeURIComponent(scheduleGroupId)}`,
    "PUT",
    { orgId, ...payload }
  );
}

export async function createScheduleAutomationJob(payload: {
  organizationId: string;
  targetType: "schedule" | "scheduleGroup";
  targetId: string;
  targetName: string;
  runAt: string;
  description: string;
  payload: Record<string, unknown>;
}): Promise<ScheduleAutomationJob> {
  return mutateJson<ScheduleAutomationJob>("/api/schedules/automations", "POST", payload);
}

export async function cancelScheduleAutomationJob(jobId: string): Promise<{ cancelled: boolean }> {
  return mutateJson<{ cancelled: boolean }>(
    `/api/schedules/automations/${encodeURIComponent(jobId)}`,
    "DELETE"
  );
}


export interface UtteranceUpdateItem {
  intentName: string;
  utterances: string[];
}

export interface UtteranceUpdateResult {
  updated: boolean;
  matchedIntents: number;
  addedUtterances: number;
  message: string;
  permissionError?: string;
}

export async function updateFlowUtterancesApi(
  orgId: string,
  flowId: string,
  updates: UtteranceUpdateItem[]
): Promise<UtteranceUpdateResult> {
  return mutateJson<UtteranceUpdateResult>(
    `/api/flows/${encodeURIComponent(flowId)}/utterances`,
    "POST",
    { orgId, updates }
  );
}

export async function fetchRecordingJobs(
  organizationId: string,
  signal?: AbortSignal
): Promise<import("./types").RecordingJobSummary[]> {
  const result = await request<{ data: import("./types").RecordingJobSummary[] }>(
    `/api/recording-jobs?orgId=${encodeURIComponent(organizationId)}`,
    signal
  );
  return result.data;
}

export async function createRecordingJobApi(
  organizationId: string,
  payload: {
    action: import("./types").RecordingJobAction;
    startDate: string;
    endDate: string;
    includeScreenRecordings: boolean;
    queueId?: string;
  }
): Promise<import("./types").RecordingJobSummary> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (memoryApiToken) headers.Authorization = `Bearer ${memoryApiToken}`;
  const res = await fetch("/api/recording-jobs", {
    method: "POST",
    headers,
    body: JSON.stringify({ orgId: organizationId, ...payload })
  });
  const body = (await res.json().catch(() => ({}))) as {
    data?: import("./types").RecordingJobSummary;
    error?: { message?: string };
  };
  if (!res.ok || !body.data) {
    throw new Error(body.error?.message ?? `Error creando Job (HTTP ${res.status})`);
  }
  return body.data;
}

export async function executeRecordingJobApi(
  organizationId: string,
  jobId: string
): Promise<import("./types").RecordingJobSummary> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (memoryApiToken) headers.Authorization = `Bearer ${memoryApiToken}`;
  const res = await fetch(`/api/recording-jobs/${encodeURIComponent(jobId)}/execute`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ orgId: organizationId })
  });
  const body = (await res.json().catch(() => ({}))) as {
    data?: import("./types").RecordingJobSummary;
    error?: { message?: string };
  };
  if (!res.ok || !body.data) {
    throw new Error(body.error?.message ?? `Error ejecutando Job (HTTP ${res.status})`);
  }
  return body.data;
}

export async function cancelRecordingJobApi(organizationId: string, jobId: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (memoryApiToken) headers.Authorization = `Bearer ${memoryApiToken}`;
  const res = await fetch(
    `/api/recording-jobs/${encodeURIComponent(jobId)}?orgId=${encodeURIComponent(organizationId)}`,
    { method: "DELETE", headers }
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(body.error?.message ?? `Error cancelando Job (HTTP ${res.status})`);
  }
}

export async function fetchFailedRecordingsApi(
  organizationId: string,
  jobId: string
): Promise<Record<string, unknown>> {
  const result = await request<{ data: Record<string, unknown> }>(
    `/api/recording-jobs/${encodeURIComponent(jobId)}/failed?orgId=${encodeURIComponent(organizationId)}`
  );
  return result.data;
}

export async function fetchStorageUsageApi(
  organizationId: string,
  startDate?: string,
  endDate?: string,
  signal?: AbortSignal
): Promise<import("./types").StorageUsageSummary> {
  const params = new URLSearchParams({ orgId: organizationId });
  if (startDate) params.set("startDate", startDate);
  if (endDate) params.set("endDate", endDate);
  const result = await request<{ data: import("./types").StorageUsageSummary }>(
    `/api/recording-storage?${params.toString()}`,
    signal
  );
  return result.data;
}
