import { AppError } from "../errors/app-error.js";
import type { MonitoringSnapshot, ServiceStatus } from "../types/monitoring.js";
import { getSnapshot as getApiTelemetry } from "./api-telemetry.js";
import { getRecentChanges } from "./genesys-audit-service.js";
import { listCertificateAuthorities } from "./genesys-certificate-service.js";
import { getIntegrationsAlerts } from "./genesys-data-actions-service.js";
import { getRealAnalytics, getRealEdges, getRealPresence } from "./genesys-monitoring-service.js";
import { listGenesysTrunksWithSrtp } from "./genesys-trunk-service.js";
import { getOrganizationById } from "./organization-service.js";

const SNAPSHOT_TTL_MS = 4_000;
const snapshotCache = new Map<string, { expiresAt: number; snapshot: MonitoringSnapshot }>();
const inFlightSnapshots = new Map<string, Promise<MonitoringSnapshot>>();

function extractAppError(result: PromiseSettledResult<unknown>): AppError | null {
  if (result.status !== "rejected") return null;
  return result.reason instanceof AppError ? result.reason : null;
}

export async function getMonitoringSnapshot(
  organizationId: string,
  options?: { force?: boolean }
): Promise<MonitoringSnapshot> {
  if (!options?.force) {
    const cached = snapshotCache.get(organizationId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.snapshot;
    }
  }

  const existing = inFlightSnapshots.get(organizationId);
  if (existing) {
    return existing;
  }

  const task = computeMonitoringSnapshot(organizationId).then((snapshot) => {
    snapshotCache.set(organizationId, {
      expiresAt: Date.now() + SNAPSHOT_TTL_MS,
      snapshot
    });
    return snapshot;
  }).finally(() => {
    if (inFlightSnapshots.get(organizationId) === task) {
      inFlightSnapshots.delete(organizationId);
    }
  });

  inFlightSnapshots.set(organizationId, task);
  return task;
}

async function computeMonitoringSnapshot(organizationId: string): Promise<MonitoringSnapshot> {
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

  let agents = {
    available: 0,
    onCall: 0,
    onBreak: 0,
    acw: 0,
    onQueue: 0,
    offQueue: 0,
    interactingOffline: 0,
    notResponding: 0
  };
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
    averageAnswerSeconds: number | null;
    averageHandleSeconds: number | null;
    waiting: number;
    interacting: number;
    longestWaitingSeconds: number;
    queueObservationsAvailable: boolean;
    queueObservationsError: string | null;
    realTimeCallsAvailable: boolean;
    voiceQualityAvailable: boolean;
    voiceQualityQuerySucceeded: boolean;
    realTimeSampleSize: number;
    realTimeSampleTotal: number | null;
    realTimeSampleTruncated: boolean;
    serviceLevelNumerator: number;
    serviceLevelDenominator: number;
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
    averageAnswerSeconds: null,
    averageHandleSeconds: null,
    waiting: 0,
    interacting: 0,
    longestWaitingSeconds: 0,
    queueObservationsAvailable: false,
    queueObservationsError: null,
    realTimeCallsAvailable: false,
    voiceQualityAvailable: false,
    voiceQualityQuerySucceeded: false,
    realTimeSampleSize: 0,
    realTimeSampleTotal: 0,
    realTimeSampleTruncated: false,
    serviceLevelNumerator: 0,
    serviceLevelDenominator: 0,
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
    extractAppError(recentChangesResult),
    extractAppError(integrationsAlertsResult)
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
        ? Math.round((concurrentChannels / trunk.maxConcurrentCalls) * 100)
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
      trunk.trunkType === "EXTERNAL" && saturationPercent !== null && saturationPercent >= 90
  );
  const callFlowSaturated =
    analyticsAvailable &&
    analytics.queueObservationsAvailable &&
    ((analytics.waiting > 0 && presenceAvailable && agents.available === 0) ||
      analytics.longestWaitingSeconds >= 120 ||
      analytics.waiting >= 10);
  const hasCriticalEdge = edges.some((edge) => edge.status === "Crítico");
  const hasInactiveEdge = edges.some((edge) => edge.status !== "Operativo");
  const presenceForbidden =
    presenceResult.status === "rejected" &&
    presenceResult.reason instanceof AppError &&
    presenceResult.reason.statusCode === 403;
  const analyticsForbidden =
    analyticsResult.status === "rejected" &&
    analyticsResult.reason instanceof AppError &&
    analyticsResult.reason.statusCode === 403;
  const queueObservationsForbidden =
    analyticsForbidden ||
    (analyticsAvailable &&
      !analytics.queueObservationsAvailable &&
      (analytics.queueObservationsError?.toLocaleLowerCase().includes("permisos") ?? false));
  const realTimeCallsForbidden =
    analyticsForbidden ||
    (analyticsAvailable &&
      !analytics.realTimeCallsAvailable &&
      (analytics.realTimeCallsError?.toLocaleLowerCase().includes("permisos") ?? false));

  const monitoringDataDegraded =
    !presenceAvailable ||
    !analyticsAvailable ||
    !analytics.queueObservationsAvailable ||
    !analytics.voiceQualityQuerySucceeded ||
    !trunksAvailable ||
    !edgesAvailable;
  const hasVoiceSampleConfidence = analytics.realTimeSampleSize >= 5;
  const hasCriticalVoiceMedia =
    analyticsAvailable &&
    analytics.voiceQualityAvailable &&
    hasVoiceSampleConfidence &&
    ((analytics.mosAverage !== null && analytics.mosAverage < 3.6) ||
      (analytics.packetLossPercent !== null && analytics.packetLossPercent > 3) ||
      (analytics.latencyMs !== null && analytics.latencyMs > 300));
  const hasDegradedVoiceMedia =
    analyticsAvailable &&
    analytics.voiceQualityAvailable &&
    ((analytics.mosAverage !== null && analytics.mosAverage < 4.0) ||
      (analytics.packetLossPercent !== null && analytics.packetLossPercent > 1) ||
      (analytics.latencyMs !== null && analytics.latencyMs > 150) ||
      trunkStatuses.some(({ trunk }) => (trunk.qosMismatchCount ?? 0) > 0));
  const hasDegradedSla =
    analyticsAvailable &&
    analytics.serviceLevelDenominator >= 10 &&
    analytics.serviceLevel !== null &&
    analytics.serviceLevel < 60;
  const overallStatus: ServiceStatus = authError
    ? "Sin datos"
    : hasCriticalExternalTrunk || hasCriticalEdge
      ? "Crítico"
      : hasDegradedExternalTrunk || hasInactiveEdge || callFlowSaturated || monitoringDataDegraded || hasCriticalVoiceMedia || hasDegradedVoiceMedia || hasDegradedSla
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
  if (presenceResult.status === "rejected" && !authError && !rateLimitError) {
    alerts.push({
      id: `${organizationId}-agents-unavailable`,
      severity: "Advertencia",
      time: nowIso,
      component: "Agentes",
      message: "No se pudieron consultar los estados de agentes en Genesys Cloud."
    });
  }
  if (analyticsResult.status === "rejected" && !authError && !rateLimitError) {
    alerts.push({
      id: `${organizationId}-analytics-unavailable`,
      severity: "Advertencia",
      time: nowIso,
      component: "Analytics",
      message: "No se pudieron consultar las métricas de Analytics de Genesys Cloud."
    });
  }
  if (analyticsAvailable && !analytics.queueObservationsAvailable) {
    alerts.push({
      id: `${organizationId}-queue-observations-unavailable`,
      severity: "Advertencia",
      time: nowIso,
      component: "Colas",
      message: analytics.queueObservationsError ?? "No se pudieron consultar las observaciones de colas."
    });
  }
  if (analyticsAvailable && !analytics.realTimeCallsAvailable) {
    alerts.push({
      id: `${organizationId}-realtime-calls-unavailable`,
      severity: "Advertencia",
      time: nowIso,
      component: "Llamadas activas",
      message: analytics.realTimeCallsError ?? "No se pudo determinar el total completo de llamadas activas."
    });
  }
  if (analyticsAvailable && !analytics.voiceQualityQuerySucceeded) {
    alerts.push({
      id: `${organizationId}-voice-quality-unavailable`,
      severity: "Advertencia",
      time: nowIso,
      component: "Calidad de voz",
      message: "No se pudieron consultar muestras actuales de calidad de voz."
    });
  }
  if (edgesResult.status === "rejected" && !edgesForbidden && !authError && !rateLimitError) {
    alerts.push({
      id: `${organizationId}-edges-unavailable`,
      severity: "Advertencia",
      time: nowIso,
      component: "Edges",
      message: "No se pudieron consultar los Edges de Genesys Cloud."
    });
  }
  if (trunksResult.status === "rejected" && !trunksForbidden && !authError && !rateLimitError) {
    alerts.push({
      id: `${organizationId}-trunks-unavailable`,
      severity: "Advertencia",
      time: nowIso,
      component: "Telefonía",
      message: "No se pudieron consultar las troncales de Genesys Cloud."
    });
  }
  if (certificatesResult.status === "rejected" && !authError && !rateLimitError) {
    alerts.push({
      id: `${organizationId}-certificates-unavailable`,
      severity: "Advertencia",
      time: nowIso,
      component: "Certificados",
      message: "No se pudieron consultar los certificados de Genesys Cloud."
    });
  }
  if (integrationsAlertsResult.status === "rejected" && !authError && !rateLimitError) {
    alerts.push({
      id: `${organizationId}-integrations-unavailable`,
      severity: "Advertencia",
      time: nowIso,
      component: "Integraciones",
      message: "No se pudieron consultar las alertas de integraciones."
    });
  }
  const recentChangesAvailable =
    recentChangesResult.status === "fulfilled" && recentChangesResult.value.available;
  const recentChangesError =
    recentChangesResult.status === "fulfilled"
      ? recentChangesResult.value.error
      : recentChangesResult.reason instanceof AppError
        ? recentChangesResult.reason.message
        : "No se pudieron consultar los cambios recientes de Genesys Cloud.";
  if (!recentChangesAvailable) {
    alerts.push({
      id: `${organizationId}-audit-unavailable`,
      severity: "Advertencia",
      time: nowIso,
      component: "Auditoría",
      message: recentChangesError ?? "No se pudieron consultar los cambios recientes de Genesys Cloud."
    });
  } else if (recentChangesResult.status === "fulfilled") {
    const criticalOAuthEvents = recentChangesResult.value.changes.filter(
      (c) => c.securityFlag === "Crítica"
    );
    if (criticalOAuthEvents.length > 0) {
      const sample = criticalOAuthEvents
        .slice(0, 3)
        .map((c) => {
          const actor = c.actorName ? `${c.actorName}${c.actorId ? ` (${c.actorId})` : ""}` : "Desconocido";
          const target = c.entityName ?? c.detail;
          const ip = c.remoteIp ? ` desde IP ${c.remoteIp}` : "";
          return `${c.category} ${c.action} en '${target}' por ${actor}${ip}`;
        })
        .join("; ");
      alerts.push({
        id: `${organizationId}-oauth-security-audit`,
        severity: "Crítica",
        time: criticalOAuthEvents[0]?.time ?? nowIso,
        component: "Seguridad OAuth · Posible Hackeo",
        message: `Se detectaron ${criticalOAuthEvents.length} cambio(s) crítico(s) en OAuth/privilegios en las últimas 24h: ${sample}. Revisar en la pestaña Auditoría.`
      });
    }

    const warningSecEvents = recentChangesResult.value.changes.filter(
      (c) => c.securityFlag === "Advertencia" && (c.category === "Seguridad / Roles" || c.category === "OAuth")
    );
    if (warningSecEvents.length > 0) {
      const sampleWarn = warningSecEvents
        .slice(0, 2)
        .map((c) => `${c.action} en ${c.entityName ?? c.detail}${c.remoteIp ? ` (${c.remoteIp})` : ""}`)
        .join("; ");
      alerts.push({
        id: `${organizationId}-security-audit-warn`,
        severity: "Advertencia",
        time: warningSecEvents[0]?.time ?? nowIso,
        component: "Auditoría de Seguridad",
        message: `${warningSecEvents.length} evento(s) relevante(s) de seguridad/roles en las últimas 24h: ${sampleWarn}.`
      });
    }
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
    // Emit one critical alert per saturation threshold level (90 / 95 / 100 %)
    const trunks100 = saturatedExternalTrunks.filter((t) => (t.saturationPercent ?? 0) >= 100);
    const trunks95  = saturatedExternalTrunks.filter((t) => (t.saturationPercent ?? 0) >= 95 && (t.saturationPercent ?? 0) < 100);
    const trunks90  = saturatedExternalTrunks.filter((t) => (t.saturationPercent ?? 0) >= 90 && (t.saturationPercent ?? 0) < 95);
    if (trunks100.length > 0) {
      alerts.push({
        id: `${organizationId}-trunk-saturation-100`,
        severity: "Crítica",
        time: nowIso,
        component: "Telefonía",
        message: `🚨 Saturación total (100%): ${trunks100.map((t) => t.trunk.trunkName).join(", ")}. Ningún canal disponible — las llamadas serán rechazadas.`
      });
    }
    if (trunks95.length > 0) {
      alerts.push({
        id: `${organizationId}-trunk-saturation-95`,
        severity: "Crítica",
        time: nowIso,
        component: "Telefonía",
        message: `⚠️ Saturación crítica (≥95%): ${trunks95.map((t) => `${t.trunk.trunkName} ${t.saturationPercent}%`).join(", ")}. Capacidad casi agotada.`
      });
    }
    if (trunks90.length > 0) {
      alerts.push({
        id: `${organizationId}-trunk-saturation-90`,
        severity: "Advertencia",
        time: nowIso,
        component: "Telefonía",
        message: `⚠️ Saturación elevada (≥90%): ${trunks90.map((t) => `${t.trunk.trunkName} ${t.saturationPercent}%`).join(", ")}. Monitorear de cerca.`
      });
    }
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
  const qosTrunks = trunkStatuses.filter(({ trunk }) => (trunk.qosMismatchCount ?? 0) > 0);
  if (qosTrunks.length > 0) {
    alerts.push({
      id: `${organizationId}-trunk-qos-mismatch`,
      severity: "Advertencia",
      time: nowIso,
      component: "Telefonía · QoS",
      message: `Discrepancia QoS detectada en troncales: ${qosTrunks.map(({ trunk }) => `${trunk.trunkName} (${trunk.qosMismatchCount})`).join(", ")}.`
    });
  }
  if (analyticsAvailable && analytics.voiceQualityAvailable) {
    const mos = analytics.mosAverage;
    const lat = analytics.latencyMs;
    const loss = analytics.packetLossPercent;
    const criticalReasons: string[] = [];
    const warningReasons: string[] = [];
    if (mos !== null && mos < 3.6) criticalReasons.push(`MOS ${mos}`);
    else if (mos !== null && mos < 4.0) warningReasons.push(`MOS ${mos}`);
    if (loss !== null && loss > 3) criticalReasons.push(`Pérdida RTP ${loss}%`);
    else if (loss !== null && loss > 1) warningReasons.push(`Pérdida RTP ${loss}%`);
    if (lat !== null && lat > 300) criticalReasons.push(`Latencia ${lat} ms`);
    else if (lat !== null && lat > 150) warningReasons.push(`Latencia ${lat} ms`);

    if (criticalReasons.length > 0) {
      alerts.push({
        id: `${organizationId}-voice-quality-critical`,
        severity: hasVoiceSampleConfidence ? "Crítica" : "Advertencia",
        time: nowIso,
        component: "Telefonía · Calidad RTP",
        message: `Degradación severa de medios (${criticalReasons.join(" · ")}) en muestra de ${analytics.realTimeSampleSize} llamadas. Revisar aislamiento Agente vs Carrier en Telefonía y red.`
      });
    } else if (warningReasons.length > 0) {
      alerts.push({
        id: `${organizationId}-voice-quality-warning`,
        severity: "Advertencia",
        time: nowIso,
        component: "Telefonía · Calidad RTP",
        message: `Calidad RTP moderadamente degradada (${warningReasons.join(" · ")}) en muestra de ${analytics.realTimeSampleSize} llamadas.`
      });
    }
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
    recentChangesResult.status === "fulfilled" ? recentChangesResult.value.changes : [];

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
    availability: {
      analytics: analyticsAvailable,
      queueObservations: analyticsAvailable && analytics.queueObservationsAvailable,
      realTimeCalls: analyticsAvailable && analytics.realTimeCallsAvailable,
      voiceQuality: analyticsAvailable && analytics.voiceQualityAvailable,
      agents: presenceAvailable,
      trunks: trunksAvailable,
      edges: edgesAvailable,
      alerts: true,
      recentChanges: recentChangesAvailable,
      realTimeSampleSize: analytics.realTimeSampleSize,
      realTimeSampleTotal: analytics.realTimeSampleTotal,
      realTimeSampleTruncated: analytics.realTimeSampleTruncated,
      analyticsForbidden,
      queueObservationsForbidden,
      realTimeCallsForbidden,
      agentsForbidden: presenceForbidden,
      trunksForbidden,
      edgesForbidden
    },
    summary: {
      waitingInteractions:
        analyticsAvailable && analytics.queueObservationsAvailable ? analytics.waiting : 0,
      maxWaitSeconds:
        analyticsAvailable && analytics.queueObservationsAvailable ? analytics.longestWaitingSeconds : 0,
      averageAnswerSeconds: analyticsAvailable ? analytics.averageAnswerSeconds : null,
      averageHandleSeconds: analyticsAvailable ? analytics.averageHandleSeconds : null,
      slaPercent: analyticsAvailable ? analytics.serviceLevel : null,
      slaNumerator: analyticsAvailable ? analytics.serviceLevelNumerator : 0,
      slaDenominator: analyticsAvailable ? analytics.serviceLevelDenominator : 0,
      interactingCalls:
        analyticsAvailable && analytics.queueObservationsAvailable ? analytics.interacting : 0,
      offeredCalls: analyticsAvailable ? analytics.offered : 0,
      answeredCalls: analyticsAvailable ? analytics.answered : 0,
      abandonedCalls: analyticsAvailable ? analytics.abandoned : 0,
      inboundCalls: analyticsAvailable ? analytics.inbound : 0,
      outboundCalls: analyticsAvailable ? analytics.outbound : 0,
      inboundRealTimeCalls:
        analyticsAvailable && analytics.realTimeCallsAvailable ? analytics.inboundRealTime : null,
      outboundRealTimeCalls:
        analyticsAvailable && analytics.realTimeCallsAvailable ? analytics.outboundRealTime : null,
      realTimeCallsError: analyticsAvailable ? analytics.realTimeCallsError : analyticsFailureMessage,
      agents
    },
    criticalQueues:
      analyticsAvailable && analytics.queueObservationsAvailable ? analytics.criticalQueues : [],
    telephony: {
      dataSource: telephonyDataSource,
      platformRegion: organization.region,
      mosAverage: analyticsAvailable && analytics.voiceQualityAvailable ? analytics.mosAverage : null,
      jitterMs: null,
      latencyMs: analyticsAvailable && analytics.voiceQualityAvailable ? analytics.latencyMs : null,
      packetLossPercent:
        analyticsAvailable && analytics.voiceQualityAvailable ? analytics.packetLossPercent : null,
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
        id: edge.id,
        name: edge.name,
        status: edge.status,
        region: edge.region,
        onlineStatus: edge.onlineStatus,
        statusCode: edge.statusCode,
        architecture: edge.architecture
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
    recentChangesError: recentChangesAvailable ? null : recentChangesError,
    alerts
  };
}
