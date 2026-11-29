import { AppError } from "../errors/app-error.js";
import type { MonitoringSnapshot, ServiceStatus } from "../types/monitoring.js";
import { getSnapshot as getApiTelemetry } from "./api-telemetry.js";
import { getRecentChanges } from "./genesys-audit-service.js";
import { listCertificateAuthorities } from "./genesys-certificate-service.js";
import { getIntegrationsAlerts } from "./genesys-data-actions-service.js";
import { getRealAnalytics, getRealEdges, getRealPresence } from "./genesys-monitoring-service.js";
import { listGenesysTrunksWithSrtp } from "./genesys-trunk-service.js";
import { getOrganizationById } from "./organization-service.js";

function extractAppError(result: PromiseSettledResult<unknown>): AppError | null {
  if (result.status !== "rejected") return null;
  return result.reason instanceof AppError ? result.reason : null;
}

export async function getMonitoringSnapshot(organizationId: string): Promise<MonitoringSnapshot> {
  const organization = await getOrganizationById(organizationId);
  if (!organization) {
    throw new AppError(`No existe la organización '${organizationId}'.`, 404, "ORGANIZATION_NOT_FOUND");
  }

  const [
    presenceResult,
    analyticsResult,
    edgesResult,
    trunksResult,
    certificatesResult,
    recentChangesResult,
    integrationsAlertsResult
  ] = await Promise.allSettled([
    getRealPresence(organizationId),
    getRealAnalytics(organizationId),
    getRealEdges(organizationId),
    listGenesysTrunksWithSrtp(organizationId),
    listCertificateAuthorities(organizationId),
    getRecentChanges(organizationId),
    getIntegrationsAlerts(organizationId)
  ]);

  let agents = { available: 0, onCall: 0, onBreak: 0, acw: 0 };
  let presenceAvailable = false;
  if (presenceResult.status === "fulfilled") {
    agents = presenceResult.value;
    presenceAvailable = true;
  }

  let analytics: {
    offered: number;
    answered: number;
    abandoned: number;
    inbound: number;
    outbound: number;
    inboundRealTime: number | null;
    outboundRealTime: number | null;
    realTimeCallsError: string | null;
    serviceLevel: number | null;
    averageAnswerSeconds: number;
    averageHandleSeconds: number;
    waiting: number;
    interacting: number;
    longestWaitingSeconds: number;
    criticalQueues: MonitoringSnapshot["criticalQueues"];
    mosAverage: number | null;
    latencyMs: number | null;
    packetLossPercent: number | null;
  } = {
    offered: 0,
    answered: 0,
    abandoned: 0,
    inbound: 0,
    outbound: 0,
    inboundRealTime: null,
    outboundRealTime: null,
    realTimeCallsError: null,
    serviceLevel: null,
    averageAnswerSeconds: 0,
    averageHandleSeconds: 0,
    waiting: 0,
    interacting: 0,
    longestWaitingSeconds: 0,
    criticalQueues: [],
    mosAverage: null,
    latencyMs: null,
    packetLossPercent: null
  };
  let analyticsAvailable = false;
  if (analyticsResult.status === "fulfilled") {
    analytics = analyticsResult.value;
    analyticsAvailable = true;
  }

  let edgesForbidden = false;
  let edges: Awaited<ReturnType<typeof getRealEdges>> = [];
  let edgesAvailable = false;
  if (edgesResult.status === "fulfilled") {
    edges = edgesResult.value;
    edgesAvailable = true;
  } else if (edgesResult.reason instanceof AppError && edgesResult.reason.statusCode === 403) {
    edgesForbidden = true;
  }

  let trunksForbidden = false;
  let srtpTrunks: Awaited<ReturnType<typeof listGenesysTrunksWithSrtp>> = [];
  let trunksAvailable = false;
  if (trunksResult.status === "fulfilled") {
    srtpTrunks = trunksResult.value;
    trunksAvailable = true;
  } else if (trunksResult.reason instanceof AppError && trunksResult.reason.statusCode === 403) {
    trunksForbidden = true;
  }

  const allErrors = [
    extractAppError(presenceResult),
    extractAppError(analyticsResult),
    extractAppError(edgesResult),
    extractAppError(trunksResult),
    extractAppError(certificatesResult),
    extractAppError(recentChangesResult)
  ].filter((err): err is AppError => err !== null);

  const authError = allErrors.find(
    (err) =>
      err.statusCode === 401 ||
      err.code === "GENESYS_CREDENTIALS_NOT_FOUND" ||
      err.code === "INVALID_GENESYS_REGION"
  );
  const rateLimitError = allErrors.find((err) => err.statusCode === 429);

  const telephonyForbidden = edgesForbidden && trunksForbidden;
  const telephonyDataSource: MonitoringSnapshot["telephony"]["dataSource"] =
    trunksAvailable || edgesAvailable
      ? "Genesys Cloud"
      : telephonyForbidden
        ? "Sin permisos"
        : "Sin datos";

  const computeTrunkMetrics = (trunk: Awaited<ReturnType<typeof listGenesysTrunksWithSrtp>>[number]) => {
    const concurrentChannels =
      trunk.inboundCalls !== null && trunk.outboundCalls !== null
        ? trunk.inboundCalls + trunk.outboundCalls
        : null;
    const saturationPercent =
      concurrentChannels !== null && trunk.maxConcurrentCalls && trunk.maxConcurrentCalls > 0
        ? Math.min(100, Math.round((concurrentChannels / trunk.maxConcurrentCalls) * 100))
        : null;
    return { concurrentChannels, saturationPercent };
  };

  const resolveTrunkStatus = (
    trunk: Awaited<ReturnType<typeof listGenesysTrunksWithSrtp>>[number],
    saturationPercent: number | null
  ): ServiceStatus => {
    if (trunk.trunkType !== "EDGE") {
      if (!trunk.inService || trunk.connected === false || (saturationPercent !== null && saturationPercent >= 95)) {
        return "Crítico";
      }
      if (!trunk.enabled || (saturationPercent !== null && saturationPercent >= 80)) {
        return "Degradado";
      }
      return "Operativo";
    }
    if (!trunk.enabled || !trunk.inService) return "Degradado";
    return "Operativo";
  };

  const trunkStatuses = srtpTrunks.map((trunk) => {
    const { concurrentChannels, saturationPercent } = computeTrunkMetrics(trunk);
    return {
      trunk,
      concurrentChannels,
      saturationPercent,
      status: resolveTrunkStatus(trunk, saturationPercent)
    };
  });

  const hasCriticalExternalTrunk = trunkStatuses.some(
    ({ trunk, status }) => trunk.trunkType !== "EDGE" && status === "Crítico"
  );
  const hasDegradedExternalTrunk = trunkStatuses.some(
    ({ trunk, status }) => trunk.trunkType !== "EDGE" && status === "Degradado"
  );
  const saturatedExternalTrunks = trunkStatuses.filter(
    ({ trunk, saturationPercent }) =>
      trunk.trunkType === "EXTERNAL" && saturationPercent !== null && saturationPercent >= 80
  );
  const callFlowSaturated =
    analyticsAvailable &&
    ((analytics.waiting > 0 && presenceAvailable && agents.available === 0) ||
      analytics.longestWaitingSeconds >= 120 ||
      analytics.waiting >= 10);
  const hasCriticalEdge = edges.some((edge) => edge.status === "Crítico");
  const hasInactiveEdge = edges.some((edge) => edge.status !== "Operativo");
  const overallStatus: ServiceStatus = authError
    ? "Sin datos"
    : hasCriticalExternalTrunk || hasCriticalEdge
      ? "Crítico"
      : hasDegradedExternalTrunk || hasInactiveEdge || callFlowSaturated
        ? "Degradado"
        : presenceAvailable || analyticsAvailable || trunksAvailable || edgesAvailable
          ? "Operativo"
          : "Sin datos";

  const alerts: MonitoringSnapshot["alerts"] = [];
  const nowIso = new Date().toISOString();

  if (authError) {
    alerts.push({
      id: `${organizationId}-oauth-error`,
      severity: "Crítica",
      time: nowIso,
      component: "Autenticación OAuth",
      message: authError.message
    });
  }
  if (rateLimitError) {
    alerts.push({
      id: `${organizationId}-rate-limit`,
      severity: "Advertencia",
      time: nowIso,
      component: "Genesys API",
      message: rateLimitError.message
    });
  }

  if (certificatesResult.status === "fulfilled") {
    for (const certificate of certificatesResult.value) {
      if (certificate.severity === "Urgente" || certificate.severity === "Expirado") {
        alerts.push({
          id: `${organizationId}-certificate-${certificate.id}`,
          severity: "Crítica",
          time: nowIso,
          component: "Certificados",
          message:
            certificate.severity === "Expirado"
              ? `El certificado '${certificate.name}' ya expiró.`
              : `El certificado '${certificate.name}' vence en ${certificate.daysRemaining} días.`
        });
      } else if (certificate.severity === "Advertencia") {
        alerts.push({
          id: `${organizationId}-certificate-${certificate.id}`,
          severity: "Advertencia",
          time: nowIso,
          component: "Certificados",
          message: `El certificado '${certificate.name}' vence en ${certificate.daysRemaining} días.`
        });
      }
    }
  }

  if (telephonyForbidden) {
    alerts.push({
      id: `${organizationId}-telephony-forbidden`,
      severity: "Advertencia",
      time: nowIso,
      component: "Telefonía",
      message:
        "El cliente OAuth no tiene el permiso 'telephony:plugin:all'. Edges y trunks no pueden consultarse."
    });
  }
  if (hasCriticalExternalTrunk || hasDegradedExternalTrunk) {
    alerts.push({
      id: `${organizationId}-trunk-service`,
      severity: hasCriticalExternalTrunk ? "Crítica" : "Advertencia",
      time: nowIso,
      component: "Telefonía",
      message: hasCriticalExternalTrunk
        ? "Una o más troncales externas/digitales están desconectadas o fuera de servicio."
        : "Una o más troncales externas/digitales están deshabilitadas."
    });
  }
  if (saturatedExternalTrunks.length > 0) {
    const highest = Math.max(...saturatedExternalTrunks.map((item) => item.saturationPercent ?? 0));
    alerts.push({
      id: `${organizationId}-trunk-saturation`,
      severity: highest >= 95 ? "Crítica" : "Advertencia",
      time: nowIso,
      component: "Telefonía",
      message: `Saturación en troncal externa (${highest}% de capacidad máxima de llamadas simultáneas).`
    });
  }
  if (callFlowSaturated) {
    alerts.push({
      id: `${organizationId}-call-flow-saturation`,
      severity: analytics.longestWaitingSeconds >= 180 || analytics.waiting >= 20 ? "Crítica" : "Advertencia",
      time: nowIso,
      component: "Flujo de llamadas",
      message: `Saturación detectada: ${analytics.waiting} llamadas en espera (máx. ${analytics.longestWaitingSeconds}s, ${agents.available} agentes disponibles).`
    });
  }
  if (hasInactiveEdge) {
    alerts.push({
      id: `${organizationId}-edge-state`,
      severity: hasCriticalEdge ? "Crítica" : "Advertencia",
      time: nowIso,
      component: "Edges",
      message: hasCriticalEdge
        ? "Uno o más Edge están desconectados (OFFLINE) o con error."
        : "Uno o más Edge están en estado degradado."
    });
  }
  if (analyticsAvailable && analytics.abandoned > 0) {
    alerts.push({
      id: `${organizationId}-abandoned`,
      severity: "Advertencia",
      time: nowIso,
      component: "Colas",
      message: `${analytics.abandoned} llamadas fueron abandonadas en las últimas 24 horas.`
    });
  }
  if (integrationsAlertsResult.status === "fulfilled") {
    for (const item of integrationsAlertsResult.value) {
      alerts.push({ ...item, time: nowIso });
    }
  }

  const recentChanges: MonitoringSnapshot["recentChanges"] =
    recentChangesResult.status === "fulfilled" ? recentChangesResult.value : [];

  const telemetry = getApiTelemetry(organizationId);
  const analyticsFailureMessage =
    analyticsResult.status === "rejected"
      ? analyticsResult.reason instanceof Error
        ? analyticsResult.reason.message
        : "Las consultas de Analytics de Genesys Cloud no están disponibles."
      : null;

  return {
    organizationId,
    generatedAt: nowIso,
    overallStatus,
    summary: {
      waitingInteractions: analyticsAvailable ? analytics.waiting : 0,
      maxWaitSeconds: analyticsAvailable ? analytics.longestWaitingSeconds : 0,
      averageAnswerSeconds: analyticsAvailable ? analytics.averageAnswerSeconds : 0,
      averageHandleSeconds: analyticsAvailable ? analytics.averageHandleSeconds : 0,
      slaPercent: analyticsAvailable ? analytics.serviceLevel : null,
      interactingCalls: analyticsAvailable ? analytics.interacting : 0,
      offeredCalls: analyticsAvailable ? analytics.offered : 0,
      answeredCalls: analyticsAvailable ? analytics.answered : 0,
      abandonedCalls: analyticsAvailable ? analytics.abandoned : 0,
      inboundCalls: analyticsAvailable ? analytics.inbound : 0,
      outboundCalls: analyticsAvailable ? analytics.outbound : 0,
      inboundRealTimeCalls: analyticsAvailable ? analytics.inboundRealTime : null,
      outboundRealTimeCalls: analyticsAvailable ? analytics.outboundRealTime : null,
      realTimeCallsError: analyticsAvailable ? analytics.realTimeCallsError : analyticsFailureMessage,
      agents
    },
    criticalQueues: analyticsAvailable ? analytics.criticalQueues : [],
    telephony: {
      dataSource: telephonyDataSource,
      platformRegion: organization.region,
      mosAverage: analyticsAvailable ? analytics.mosAverage : null,
      jitterMs: null,
      latencyMs: analyticsAvailable ? analytics.latencyMs : null,
      packetLossPercent: analyticsAvailable ? analytics.packetLossPercent : null,
      sipTrunks: trunkStatuses.map(({ trunk, concurrentChannels, saturationPercent, status }) => ({
        trunkId: trunk.trunkId,
        name: trunk.trunkName,
        trunkType: trunk.trunkType,
        trunkBaseName: trunk.trunkBaseName,
        inherited: trunk.inherited,
        status,
        concurrentChannels,
        inboundCalls: trunk.inboundCalls,
        outboundCalls: trunk.outboundCalls,
        maxConcurrentCalls: trunk.maxConcurrentCalls,
        saturationPercent,
        qosMismatchCount: trunk.qosMismatchCount,
        connected: trunk.connected,
        sipServers: trunk.sipServers,
        transport: trunk.transport,
        maxCallRate: trunk.maxCallRate,
        terminationFqdn: trunk.terminationFqdn,
        source: "Genesys Cloud",
        prioritizedSrtpCipherSuites: trunk.prioritizedSrtpCipherSuites,
        ringback: undefined,
        disconnectIdleRtp: undefined,
        preferredCodecs: trunk.preferredCodecs
      })),
      edges: edges.map((edge) => ({
        name: edge.name,
        status: edge.status,
        region: edge.region
      }))
    },
    integrations: {
      services: [
        {
          name: "Genesys Cloud API",
          status: authError
            ? "Crítico"
            : presenceAvailable || analyticsAvailable || trunksAvailable || edgesAvailable
              ? "Operativo"
              : "Sin datos",
          successPercent: telemetry.successPercent,
          latencyMs: telemetry.avgLatencyMs,
          errors429: telemetry.errors429,
          errors5xx: telemetry.errors5xx
        }
      ],
      rateLimits: {
        requestsPerMinute: telemetry.requestsPerMinute,
        limitPerMinute: telemetry.limitPerMinute,
        errors429: telemetry.errors429,
        errors5xx: telemetry.errors5xx,
        windowStartedAt: telemetry.windowStartedAt
      }
    },
    recentChanges,
    alerts
  };
}
