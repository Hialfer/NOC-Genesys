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
