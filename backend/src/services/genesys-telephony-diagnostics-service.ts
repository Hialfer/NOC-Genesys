import { AppError } from "../errors/app-error.js";
import type { ServiceStatus } from "../types/monitoring.js";
import { genesysRequest } from "./genesys-client.js";
import { getRealEdges } from "./genesys-monitoring-service.js";
import { listGenesysTrunksWithSrtp } from "./genesys-trunk-service.js";
import { getOrganizationById } from "./organization-service.js";

export interface LegMediaSummary {
  label: string;
  sampleSessions: number;
  mosAverage: number | null;
  mosMin: number | null;
  mosP10: number | null;
  latencyAvgMs: number | null;
  latencyP95Ms: number | null;
  latencyMaxMs: number | null;
  packetLossPercent: number | null;
  receivedPackets: number;
  discardedPackets: number;
  invalidPackets: number;
  underrunPackets: number;
  overrunPackets: number;
  zeroRtpSessions: number;
  status: ServiceStatus;
}

export interface SignalingSummary {
  totalConversations: number;
  endedVoiceSessions: number;
  pddSamples: number;
  pddAvgMs: number | null;
  pddP95Ms: number | null;
  pddStatus: ServiceStatus;
  connectedCalls: number;
  shortDropsCount: number;
  shortDropsPercent: number | null;
  zeroRtpCallsCount: number;
  zeroRtpCallsPercent: number | null;
  transportFailureCount: number;
  transportFailurePercent: number | null;
  errorDisconnectCount: number;
  peerDisconnectCount: number;
  disconnectBreakdown: Array<{ type: string; count: number; percent: number }>;
  errorCodes: Array<{ code: string; count: number }>;
}

export interface AffectedAgentTelemetry {
  userId: string;
  name: string;
  sessions: number;
  degradedSessions: number;
  mosAvg: number | null;
  packetLossPercent: number | null;
  latencyMaxMs: number | null;
  transportFailures: number;
  sampleConversationId: string;
}

export interface EdgeMediaHealth {
  edgeId: string;
  edgeName: string;
  sessions: number;
  mosAvg: number | null;
  packetLossPercent: number | null;
  transportFailures: number;
  errorDisconnects: number;
  status: ServiceStatus;
}

export interface TelephonyIncidentSample {
  conversationId: string;
  time: string | null;
  direction: string | null;
  leg: "agent" | "external" | "mixed";
  reason: string;
  severity: "Crítica" | "Advertencia";
  mos: number | null;
  latencyMs: number | null;
  packetLossPercent: number | null;
  disconnectType: string | null;
  errorCode: string | null;
  edgeName: string | null;
  agentName: string | null;
}

export type IsolationVerdict =
  | "HEALTHY"
  | "AGENT_ISP"
  | "CARRIER_TRUNK"
  | "TRANSPORT_FIREWALL_NAT"
  | "EDGE_INFRA"
  | "MIXED"
  | "INSUFFICIENT_DATA";

export interface TelephonyIsolationResult {
  verdict: IsolationVerdict;
  severity: ServiceStatus;
  confidence: "Alta" | "Media" | "Baja";
  title: string;
  summary: string;
  evidence: string[];
  recommendedActions: string[];
}

export interface TelephonyDiagnosticsResult {
  organizationId: string;
  generatedAt: string;
  windowHours: number;
  available: boolean;
  forbidden: boolean;
  error: string | null;
  note: string;
  sampledConversations: number;
  totalHits: number | null;
  truncated: boolean;
  agentLeg: LegMediaSummary;
  externalLeg: LegMediaSummary;
  signaling: SignalingSummary;
  affectedAgents: AffectedAgentTelemetry[];
  edgeMediaHealth: EdgeMediaHealth[];
  incidentSamples: TelephonyIncidentSample[];
  isolation: TelephonyIsolationResult;
}

interface RawMediaStat {
  codecs?: string[];
  minMos?: number;
  minRFactor?: number;
  maxLatencyMs?: number;
  receivedPackets?: number;
  discardedPackets?: number;
  invalidPackets?: number;
  overrunPackets?: number;
  underrunPackets?: number;
  duplicatePackets?: number;
}

interface RawSegment {
  segmentType?: string;
  segmentStart?: string;
  segmentEnd?: string;
  disconnectType?: string;
  errorCode?: string;
  q850ResponseCode?: number;
  sipResponseCode?: number;
}

interface RawSession {
  sessionId?: string;
  mediaType?: string;
  edgeId?: string;
  direction?: string;
  mediaEndpointStats?: RawMediaStat[];
  segments?: RawSegment[];
}

interface RawParticipant {
  participantId?: string;
  participantName?: string;
  purpose?: string;
  userId?: string;
  sessions?: RawSession[];
}

interface RawConversation {
  conversationId?: string;
  conversationStart?: string;
  conversationEnd?: string | null;
  originatingDirection?: string;
  mediaStatsMinConversationMos?: number;
  participants?: RawParticipant[];
}

interface LegAccumulator {
  label: string;
  sampleSessions: number;
  mosValues: number[];
  latencyValues: number[];
  receivedPackets: number;
  discardedPackets: number;
  invalidPackets: number;
  underrunPackets: number;
  overrunPackets: number;
  zeroRtpSessions: number;
}

const DIAG_TTL_MS = 15_000;
const USER_DIR_TTL_MS = 5 * 60 * 1000;
const diagCache = new Map<string, { expiresAt: number; data: TelephonyDiagnosticsResult }>();
const inFlightDiag = new Map<string, Promise<TelephonyDiagnosticsResult>>();
const userDirCache = new Map<string, { expiresAt: number; names: Map<string, string> }>();

async function loadUserNamesDirectory(organizationId: string, signal?: AbortSignal): Promise<Map<string, string>> {
  const cached = userDirCache.get(organizationId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.names;
  }
  const names = new Map<string, string>();
  try {
    for (let page = 1; page <= 10; page++) {
      const res = await genesysRequest<{
        entities?: Array<{ id?: string; name?: string }>;
        pageCount?: number;
      }>(organizationId, `/api/v2/users?pageSize=500&state=any&pageNumber=${page}`, { signal });
      for (const u of res.entities ?? []) {
        if (u.id && u.name) names.set(u.id, u.name.trim());
      }
      if (!res.pageCount || page >= res.pageCount) break;
    }
    userDirCache.set(organizationId, { expiresAt: Date.now() + USER_DIR_TTL_MS, names });
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 429 || error.statusCode === 499)) {
      throw error;
    }
    // 403 or unavailable -> fallback cleanly to userId
  }
  return names;
}

function createLegAccumulator(label: string): LegAccumulator {
  return {
    label,
    sampleSessions: 0,
    mosValues: [],
    latencyValues: [],
    receivedPackets: 0,
    discardedPackets: 0,
    invalidPackets: 0,
    underrunPackets: 0,
    overrunPackets: 0,
    zeroRtpSessions: 0
  };
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? null;
}

function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function evaluateMediaStatus(
  mosAvg: number | null,
  latencyAvg: number | null,
  lossPct: number | null,
  samples: number
): ServiceStatus {
  if (samples === 0 && mosAvg === null && latencyAvg === null && lossPct === null) {
    return "Sin datos";
  }
  if (
    (mosAvg !== null && mosAvg < 3.6) ||
    (lossPct !== null && lossPct > 3) ||
    (latencyAvg !== null && latencyAvg > 300)
  ) {
    return "Crítico";
  }
  if (
    (mosAvg !== null && mosAvg < 4.0) ||
    (lossPct !== null && lossPct > 1) ||
    (latencyAvg !== null && latencyAvg > 150)
  ) {
    return "Degradado";
  }
  return "Operativo";
}

function finalizeLeg(acc: LegAccumulator): LegMediaSummary {
  const mosAverage =
    acc.mosValues.length > 0
      ? round(acc.mosValues.reduce((a, b) => a + b, 0) / acc.mosValues.length, 2)
      : null;
  const mosMin = acc.mosValues.length > 0 ? round(Math.min(...acc.mosValues), 2) : null;
  const mosP10Raw = percentile(acc.mosValues, 10);
  const mosP10 = mosP10Raw !== null ? round(mosP10Raw, 2) : null;

  const latencyAvgMs =
    acc.latencyValues.length > 0
      ? Math.round(acc.latencyValues.reduce((a, b) => a + b, 0) / acc.latencyValues.length)
      : null;
  const latencyP95Raw = percentile(acc.latencyValues, 95);
  const latencyP95Ms = latencyP95Raw !== null ? Math.round(latencyP95Raw) : null;
  const latencyMaxMs = acc.latencyValues.length > 0 ? Math.round(Math.max(...acc.latencyValues)) : null;

  const totalPackets = acc.receivedPackets + acc.discardedPackets;
  const packetLossPercent =
    totalPackets > 0 ? round((acc.discardedPackets / totalPackets) * 100, 2) : null;

  const status = evaluateMediaStatus(mosAverage, latencyAvgMs, packetLossPercent, acc.sampleSessions);

  return {
    label: acc.label,
    sampleSessions: acc.sampleSessions,
    mosAverage,
    mosMin,
    mosP10,
    latencyAvgMs,
    latencyP95Ms,
    latencyMaxMs,
    packetLossPercent,
    receivedPackets: acc.receivedPackets,
    discardedPackets: acc.discardedPackets,
    invalidPackets: acc.invalidPackets,
    underrunPackets: acc.underrunPackets,
    overrunPackets: acc.overrunPackets,
    zeroRtpSessions: acc.zeroRtpSessions,
    status
  };
}

function resolvePddStatus(pddP95Ms: number | null, pddAvgMs: number | null): ServiceStatus {
  const metric = pddP95Ms ?? pddAvgMs;
  if (metric === null) return "Sin datos";
  if (metric > 4000) return "Crítico";
  if (metric > 2000) return "Degradado";
  return "Operativo";
}

function buildEmptyDiagnostics(
  organizationId: string,
  windowHours: number,
  options: { available: boolean; forbidden: boolean; error: string | null }
): TelephonyDiagnosticsResult {
  return {
    organizationId,
    generatedAt: new Date().toISOString(),
    windowHours,
    available: options.available,
    forbidden: options.forbidden,
    error: options.error,
    note: "Genesys Analytics mediaEndpointStats no expone jitterMs nativo; usa maxLatencyMs, minMos, packetLoss, invalid/underrun/overrun packets y correlación por tramo.",
    sampledConversations: 0,
    totalHits: 0,
    truncated: false,
    agentLeg: finalizeLeg(createLegAccumulator("Tramo Agente (WebRTC / Estación)")),
    externalLeg: finalizeLeg(createLegAccumulator("Tramo Externo (Carrier / Troncal)")),
    signaling: {
      totalConversations: 0,
      endedVoiceSessions: 0,
      pddSamples: 0,
      pddAvgMs: null,
      pddP95Ms: null,
      pddStatus: "Sin datos",
      connectedCalls: 0,
      shortDropsCount: 0,
      shortDropsPercent: null,
      zeroRtpCallsCount: 0,
      zeroRtpCallsPercent: null,
      transportFailureCount: 0,
      transportFailurePercent: null,
      errorDisconnectCount: 0,
      peerDisconnectCount: 0,
      disconnectBreakdown: [],
      errorCodes: []
    },
    affectedAgents: [],
    edgeMediaHealth: [],
    incidentSamples: [],
    isolation: {
      verdict: "INSUFFICIENT_DATA",
      severity: "Sin datos",
      confidence: "Baja",
      title: options.forbidden ? "Sin permisos OAuth para analítica de llamadas" : "Sin datos suficientes de llamadas recientes",
      summary: options.error ?? "No se encontraron conversaciones recientes de voz en la ventana consultada.",
      evidence: [],
      recommendedActions: options.forbidden
        ? ["Asignar el permiso 'analytics:conversationDetail:view' al cliente OAuth para habilitar el diagnóstico por tramo."]
        : ["Ampliar la ventana de análisis o verificar tráfico de voz reciente."]
    }
  };
}

export async function getTelephonyDiagnostics(
  organizationId: string,
  options?: { windowHours?: number; force?: boolean; signal?: AbortSignal }
): Promise<TelephonyDiagnosticsResult> {
  const organization = await getOrganizationById(organizationId);
  if (!organization) {
    throw new AppError(`No existe la organización '${organizationId}'.`, 404, "ORGANIZATION_NOT_FOUND");
  }

  const windowHours = Math.min(6, Math.max(1, Math.round(options?.windowHours ?? 2)));
  const cacheKey = `${organizationId}:${windowHours}`;

  if (!options?.force) {
    const cached = diagCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  const existing = inFlightDiag.get(cacheKey);
  if (existing && !options?.signal) {
    return existing;
  }

  const task = computeTelephonyDiagnostics(organizationId, windowHours, options?.signal).then((data) => {
    if (!options?.signal?.aborted) {
      diagCache.set(cacheKey, { expiresAt: Date.now() + DIAG_TTL_MS, data });
    }
    return data;
  }).finally(() => {
    if (inFlightDiag.get(cacheKey) === task) {
      inFlightDiag.delete(cacheKey);
    }
  });

  if (!options?.signal) {
    inFlightDiag.set(cacheKey, task);
  }
  return task;
}

async function computeTelephonyDiagnostics(
  organizationId: string,
  windowHours: number,
  signal?: AbortSignal
): Promise<TelephonyDiagnosticsResult> {
  const now = new Date();
  const start = new Date(now.getTime() - windowHours * 60 * 60 * 1000);
  const interval = `${start.toISOString()}/${now.toISOString()}`;
  const pageSize = 100;
  const maxPages = 3; // Up to 300 recent voice conversations — safe for rate limits & latency

  const conversations: RawConversation[] = [];
  let totalHits: number | null = null;

  try {
    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber++) {
      const page = await genesysRequest<{
        totalHits?: number;
        conversations?: RawConversation[];
      }>(organizationId, "/api/v2/analytics/conversations/details/query", {
        method: "POST",
        signal,
        body: {
          interval,
          order: "desc",
          orderBy: "conversationStart",
          paging: { pageSize, pageNumber },
          segmentFilters: [
            {
              type: "and",
              predicates: [
                {
                  type: "dimension",
                  dimension: "mediaType",
                  operator: "matches",
                  value: "voice"
                }
              ]
            }
          ]
        }
      });

      const batch = page.conversations ?? [];
      if (typeof page.totalHits === "number") totalHits = page.totalHits;
      conversations.push(...batch);
      if (batch.length < pageSize || (totalHits !== null && conversations.length >= totalHits)) {
        break;
      }
    }
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 429 || error.statusCode === 499)) {
      throw error;
    }
    const forbidden = error instanceof AppError && error.statusCode === 403;
    return buildEmptyDiagnostics(organizationId, windowHours, {
      available: false,
      forbidden,
      error: error instanceof AppError ? error.message : "No se pudieron consultar detalles de conversaciones de voz."
    });
  }

  // Gather Edge, Trunk & User directory context (cached, graceful if 403)
  const [edgesRes, trunksRes, userNamesRes] = await Promise.allSettled([
    getRealEdges(organizationId, signal),
    listGenesysTrunksWithSrtp(organizationId, undefined, signal),
    loadUserNamesDirectory(organizationId, signal)
  ]);

  const edgesList = edgesRes.status === "fulfilled" ? edgesRes.value : [];
  const trunksList = trunksRes.status === "fulfilled" ? trunksRes.value : [];
  const userNamesById = userNamesRes.status === "fulfilled" ? userNamesRes.value : new Map<string, string>();
  const edgeNameById = new Map<string, string>();
  for (const edge of edgesList) {
    if (edge.id) edgeNameById.set(edge.id, edge.name);
  }

  const agentAcc = createLegAccumulator("Tramo Agente (WebRTC / Estación)");
  const externalAcc = createLegAccumulator("Tramo Externo (Carrier / Troncal)");

  const pddValuesMs: number[] = [];
  let endedVoiceSessions = 0;
  let connectedCalls = 0;
  let shortDropsCount = 0;
  let zeroRtpCallsCount = 0;

  const disconnectCounts = new Map<string, number>();
  const errorCodeCounts = new Map<string, number>();

  interface AgentAgg {
    userId: string;
    name: string;
    sessions: number;
    degradedSessions: number;
    mosValues: number[];
    receivedPackets: number;
    discardedPackets: number;
    latencyMaxMs: number | null;
    transportFailures: number;
    sampleConversationId: string;
  }
  const agentMap = new Map<string, AgentAgg>();

  interface EdgeAgg {
    edgeId: string;
    sessions: number;
    mosValues: number[];
    receivedPackets: number;
    discardedPackets: number;
    transportFailures: number;
    errorDisconnects: number;
  }
  const edgeMap = new Map<string, EdgeAgg>();

  const incidentSamples: TelephonyIncidentSample[] = [];
  const seenIncidentIds = new Set<string>();

  for (const conv of conversations) {
    const convId = conv.conversationId ?? "";
    const convCompleted = conv.conversationEnd != null;
    let convInteractMs = 0;
    let convHasInteract = false;
    let convHasEndedZeroRtp = false;

    for (const participant of conv.participants ?? []) {
      const purpose = (participant.purpose ?? "").toLowerCase();
      const isAgentLeg = purpose === "agent" || purpose === "user";
      const isExternalLeg = purpose === "external" || purpose === "customer";
      const targetAcc = isAgentLeg ? agentAcc : isExternalLeg ? externalAcc : null;
      const resolvedAgentName = participant.userId
        ? (userNamesById.get(participant.userId) ?? participant.participantName?.trim() ?? participant.userId)
        : (participant.participantName?.trim() ?? null);

      for (const session of participant.sessions ?? []) {
        if (session.mediaType !== "voice") continue;

        const segments = session.segments ?? [];
        let firstContactMs: number | null = null;
        let firstDialStartMs: number | null = null;
        let sessionInteractDurationMs = 0;
        let sessionInteractEnded = false;
        let sessionHasEnded = false;
        let sessionDisconnectType: string | null = null;
        let sessionErrorCode: string | null = null;

        for (const seg of segments) {
          const segType = (seg.segmentType ?? "").toLowerCase();
          const segStart = seg.segmentStart ? Date.parse(seg.segmentStart) : NaN;
          const segEnd = seg.segmentEnd ? Date.parse(seg.segmentEnd) : NaN;

          if (segEnd && !Number.isNaN(segEnd)) {
            sessionHasEnded = true;
          }
          if (segType === "contacting" && !Number.isNaN(segStart) && firstContactMs === null) {
            firstContactMs = segStart;
          }
          if ((segType === "dialing" || segType === "alerting") && !Number.isNaN(segStart) && firstDialStartMs === null) {
            firstDialStartMs = segStart;
          }
          // Inbound SIP/Edge initial setup segment duration (excludes human ring wait)
          if (segType === "system" && isExternalLeg && !Number.isNaN(segStart) && !Number.isNaN(segEnd) && segEnd >= segStart) {
            const sysSetup = segEnd - segStart;
            if (sysSetup <= 15_000) pddValuesMs.push(sysSetup);
          }
          if (segType === "interact") {
            convHasInteract = true;
            if (!Number.isNaN(segStart) && !Number.isNaN(segEnd) && segEnd >= segStart) {
              sessionInteractEnded = true;
              const dur = segEnd - segStart;
              sessionInteractDurationMs += dur;
              convInteractMs += dur;
            }
          }

          if (seg.disconnectType) {
            const dt = seg.disconnectType;
            sessionDisconnectType = dt;
            disconnectCounts.set(dt, (disconnectCounts.get(dt) ?? 0) + 1);
          }

          const errPieces: string[] = [];
          if (typeof seg.sipResponseCode === "number" && seg.sipResponseCode >= 400) {
            errPieces.push(`SIP ${seg.sipResponseCode}`);
          }
          if (typeof seg.q850ResponseCode === "number" && seg.q850ResponseCode > 0) {
            errPieces.push(`Q.850 ${seg.q850ResponseCode}`);
          }
          if (typeof seg.errorCode === "string" && seg.errorCode.trim()) {
            errPieces.push(seg.errorCode.trim());
          }
          for (const code of errPieces) {
            sessionErrorCode = sessionErrorCode ?? code;
            errorCodeCounts.set(code, (errorCodeCounts.get(code) ?? 0) + 1);
          }
        }

        if (sessionHasEnded) endedVoiceSessions++;

        // Outbound signaling setup delay (contacting -> dialing, before customer phone rings)
        if (firstContactMs !== null && firstDialStartMs !== null && firstDialStartMs >= firstContactMs) {
          const setupDelay = firstDialStartMs - firstContactMs;
          if (setupDelay <= 15_000) pddValuesMs.push(setupDelay);
        }

        // Media endpoint stats for this session
        const stats = session.mediaEndpointStats ?? [];
        let sessMosMin: number | null = null;
        let sessLatMax: number | null = null;
        let sessRecv = 0;
        let sessDisc = 0;
        let sessHasAnyStats = false;

        for (const stat of stats) {
          sessHasAnyStats = true;
          if (typeof stat.minMos === "number" && stat.minMos > 0) {
            sessMosMin = sessMosMin === null ? stat.minMos : Math.min(sessMosMin, stat.minMos);
            targetAcc?.mosValues.push(stat.minMos);
          }
          if (typeof stat.maxLatencyMs === "number" && stat.maxLatencyMs >= 0) {
            sessLatMax = sessLatMax === null ? stat.maxLatencyMs : Math.max(sessLatMax, stat.maxLatencyMs);
            targetAcc?.latencyValues.push(stat.maxLatencyMs);
          }
          if (typeof stat.receivedPackets === "number" && stat.receivedPackets >= 0) {
            sessRecv += stat.receivedPackets;
            if (targetAcc) targetAcc.receivedPackets += stat.receivedPackets;
          }
          if (typeof stat.discardedPackets === "number" && stat.discardedPackets >= 0) {
            sessDisc += stat.discardedPackets;
            if (targetAcc) targetAcc.discardedPackets += stat.discardedPackets;
          }
          if (targetAcc) {
            if (typeof stat.invalidPackets === "number" && stat.invalidPackets >= 0) {
              targetAcc.invalidPackets += stat.invalidPackets;
            }
            if (typeof stat.underrunPackets === "number" && stat.underrunPackets >= 0) {
              targetAcc.underrunPackets += stat.underrunPackets;
            }
            if (typeof stat.overrunPackets === "number" && stat.overrunPackets >= 0) {
              targetAcc.overrunPackets += stat.overrunPackets;
            }
          }
        }

        const zeroRtp =
          convCompleted &&
          (isAgentLeg || isExternalLeg) &&
          sessionInteractEnded &&
          sessionInteractDurationMs >= 3000 &&
          (!sessHasAnyStats || sessRecv === 0);
        if (zeroRtp) {
          if (targetAcc) targetAcc.zeroRtpSessions++;
          convHasEndedZeroRtp = true;
        }
        if (targetAcc && (sessHasAnyStats || zeroRtp)) {
          targetAcc.sampleSessions++;
        }

        const sessLossPct =
          sessRecv + sessDisc > 0 ? round((sessDisc / (sessRecv + sessDisc)) * 100, 2) : null;
        const isTransportFail = sessionDisconnectType === "transportFailure";
        const isErrorDisconnect = sessionDisconnectType === "error";
        const isDegradedSession =
          isTransportFail ||
          isErrorDisconnect ||
          zeroRtp ||
          (sessMosMin !== null && sessMosMin < 3.6) ||
          (sessLatMax !== null && sessLatMax > 250) ||
          (sessLossPct !== null && sessLossPct > 2);

        // Agent correlation
        if (isAgentLeg && participant.userId && (sessHasAnyStats || isTransportFail || isErrorDisconnect)) {
          const agg = agentMap.get(participant.userId) ?? {
            userId: participant.userId,
            name: resolvedAgentName ?? participant.userId,
            sessions: 0,
            degradedSessions: 0,
            mosValues: [],
            receivedPackets: 0,
            discardedPackets: 0,
            latencyMaxMs: null,
            transportFailures: 0,
            sampleConversationId: convId
          };
          agg.sessions++;
          if (isDegradedSession) {
            agg.degradedSessions++;
            if (convId) agg.sampleConversationId = convId;
          }
          if (sessMosMin !== null) agg.mosValues.push(sessMosMin);
          agg.receivedPackets += sessRecv;
          agg.discardedPackets += sessDisc;
          if (sessLatMax !== null) {
            agg.latencyMaxMs = agg.latencyMaxMs === null ? sessLatMax : Math.max(agg.latencyMaxMs, sessLatMax);
          }
          if (isTransportFail) agg.transportFailures++;
          agentMap.set(participant.userId, agg);
        }

        // Edge correlation
        if (session.edgeId) {
          const edgeAgg = edgeMap.get(session.edgeId) ?? {
            edgeId: session.edgeId,
            sessions: 0,
            mosValues: [],
            receivedPackets: 0,
            discardedPackets: 0,
            transportFailures: 0,
            errorDisconnects: 0
          };
          edgeAgg.sessions++;
          if (sessMosMin !== null) edgeAgg.mosValues.push(sessMosMin);
          edgeAgg.receivedPackets += sessRecv;
          edgeAgg.discardedPackets += sessDisc;
          if (isTransportFail) edgeAgg.transportFailures++;
          if (isErrorDisconnect) edgeAgg.errorDisconnects++;
          edgeMap.set(session.edgeId, edgeAgg);
        }

        // Incident sample capture
        if (isDegradedSession && convId && !seenIncidentIds.has(`${convId}:${purpose}`) && incidentSamples.length < 12) {
          seenIncidentIds.add(`${convId}:${purpose}`);
          let reason = "Degradación RTP";
          let severity: "Crítica" | "Advertencia" = "Advertencia";

          if (isTransportFail) {
            reason = "Fallo de transporte (transportFailure)";
            severity = "Crítica";
          } else if (zeroRtp) {
            reason = "Llamada conectada sin paquetes RTP (posible bloqueo UDP/NAT)";
            severity = "Crítica";
          } else if (sessMosMin !== null && sessMosMin < 3.6) {
            reason = `MOS crítico (${round(sessMosMin, 2)})`;
            severity = "Crítica";
          } else if (sessLossPct !== null && sessLossPct > 3) {
            reason = `Pérdida RTP alta (${sessLossPct}%)`;
            severity = "Crítica";
          } else if (sessLatMax !== null && sessLatMax > 300) {
            reason = `Latencia elevada (${Math.round(sessLatMax)} ms)`;
            severity = "Crítica";
          } else if (isErrorDisconnect) {
            reason = `Desconexión por error (${sessionErrorCode ?? "error"})`;
          }

          incidentSamples.push({
            conversationId: convId,
            time: conv.conversationStart ?? null,
            direction: conv.originatingDirection ?? session.direction ?? null,
            leg: isAgentLeg ? "agent" : isExternalLeg ? "external" : "mixed",
            reason,
            severity,
            mos: sessMosMin !== null ? round(sessMosMin, 2) : null,
            latencyMs: sessLatMax !== null ? Math.round(sessLatMax) : null,
            packetLossPercent: sessLossPct,
            disconnectType: sessionDisconnectType,
            errorCode: sessionErrorCode,
            edgeName: session.edgeId ? (edgeNameById.get(session.edgeId) ?? session.edgeId) : null,
            agentName: isAgentLeg ? resolvedAgentName : null
          });
        }
      }
    }

    if (convHasInteract && conv.conversationEnd != null) {
      connectedCalls++;
      if (convInteractMs > 0 && convInteractMs <= 10_000) {
        shortDropsCount++;
      }
    }
    if (convHasEndedZeroRtp) {
      zeroRtpCallsCount++;
    }
  }

  const agentLeg = finalizeLeg(agentAcc);
  const externalLeg = finalizeLeg(externalAcc);

  const pddAvgMs =
    pddValuesMs.length > 0
      ? Math.round(pddValuesMs.reduce((a, b) => a + b, 0) / pddValuesMs.length)
      : null;
  const pddP95Raw = percentile(pddValuesMs, 95);
  const pddP95Ms = pddP95Raw !== null ? Math.round(pddP95Raw) : null;

  const totalDisconnects = [...disconnectCounts.values()].reduce((a, b) => a + b, 0);
  const transportFailureCount = disconnectCounts.get("transportFailure") ?? 0;
  const errorDisconnectCount = disconnectCounts.get("error") ?? 0;
  const peerDisconnectCount = disconnectCounts.get("peer") ?? 0;

  const disconnectBreakdown = [...disconnectCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([type, count]) => ({
      type,
      count,
      percent: totalDisconnects > 0 ? round((count / totalDisconnects) * 100, 1) : 0
    }));

  const errorCodes = [...errorCodeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([code, count]) => ({ code, count }));

  const signaling: SignalingSummary = {
    totalConversations: conversations.length,
    endedVoiceSessions,
    pddSamples: pddValuesMs.length,
    pddAvgMs,
    pddP95Ms,
    pddStatus: resolvePddStatus(pddP95Ms, pddAvgMs),
    connectedCalls,
    shortDropsCount,
    shortDropsPercent: connectedCalls > 0 ? round((shortDropsCount / connectedCalls) * 100, 1) : null,
    zeroRtpCallsCount,
    zeroRtpCallsPercent: connectedCalls > 0 ? round((zeroRtpCallsCount / connectedCalls) * 100, 1) : null,
    transportFailureCount,
    transportFailurePercent: totalDisconnects > 0 ? round((transportFailureCount / totalDisconnects) * 100, 1) : null,
    errorDisconnectCount,
    peerDisconnectCount,
    disconnectBreakdown,
    errorCodes
  };

  const affectedAgents: AffectedAgentTelemetry[] = [...agentMap.values()]
    .filter((a) => a.degradedSessions > 0)
    .sort((a, b) => b.degradedSessions - a.degradedSessions || b.transportFailures - a.transportFailures)
    .slice(0, 8)
    .map((a) => {
      const tot = a.receivedPackets + a.discardedPackets;
      return {
        userId: a.userId,
        name: a.name,
        sessions: a.sessions,
        degradedSessions: a.degradedSessions,
        mosAvg: a.mosValues.length > 0 ? round(a.mosValues.reduce((x, y) => x + y, 0) / a.mosValues.length, 2) : null,
        packetLossPercent: tot > 0 ? round((a.discardedPackets / tot) * 100, 2) : null,
        latencyMaxMs: a.latencyMaxMs !== null ? Math.round(a.latencyMaxMs) : null,
        transportFailures: a.transportFailures,
        sampleConversationId: a.sampleConversationId
      };
    });

  const edgeMediaHealth: EdgeMediaHealth[] = [...edgeMap.values()]
    .sort((a, b) => b.transportFailures + b.errorDisconnects - (a.transportFailures + a.errorDisconnects) || b.sessions - a.sessions)
    .map((e) => {
      const tot = e.receivedPackets + e.discardedPackets;
      const lossPct = tot > 0 ? round((e.discardedPackets / tot) * 100, 2) : null;
      const mosAvg = e.mosValues.length > 0 ? round(e.mosValues.reduce((x, y) => x + y, 0) / e.mosValues.length, 2) : null;
      const baseStatus = evaluateMediaStatus(mosAvg, null, lossPct, e.sessions);
      const status: ServiceStatus =
        e.transportFailures >= 3 || baseStatus === "Crítico"
          ? "Crítico"
          : e.transportFailures > 0 || baseStatus === "Degradado"
            ? "Degradado"
            : baseStatus;
      return {
        edgeId: e.edgeId,
        edgeName: edgeNameById.get(e.edgeId) ?? e.edgeId,
        sessions: e.sessions,
        mosAvg,
        packetLossPercent: lossPct,
        transportFailures: e.transportFailures,
        errorDisconnects: e.errorDisconnects,
        status
      };
    });

  const isolation = computeIsolationVerdict({
    conversationsCount: conversations.length,
    agentLeg,
    externalLeg,
    signaling,
    affectedAgents,
    edges: edgesList,
    trunks: trunksList
  });

  const truncated =
    totalHits !== null ? totalHits > conversations.length : conversations.length === pageSize * maxPages;

  return {
    organizationId,
    generatedAt: now.toISOString(),
    windowHours,
    available: true,
    forbidden: false,
    error: null,
    note: "Genesys Analytics mediaEndpointStats no expone jitterMs nativo; usa maxLatencyMs, minMos, packetLoss, invalid/underrun/overrun packets y correlación por tramo.",
    sampledConversations: conversations.length,
    totalHits,
    truncated,
    agentLeg,
    externalLeg,
    signaling,
    affectedAgents,
    edgeMediaHealth,
    incidentSamples: incidentSamples.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "Crítica" ? -1 : 1)),
    isolation
  };
}

function computeIsolationVerdict(params: {
  conversationsCount: number;
  agentLeg: LegMediaSummary;
  externalLeg: LegMediaSummary;
  signaling: SignalingSummary;
  affectedAgents: AffectedAgentTelemetry[];
  edges: Array<{ name: string; status: ServiceStatus; region: string }>;
  trunks: Array<{
    trunkName: string;
    trunkType: string | null;
    inService: boolean;
    enabled: boolean;
    connected: boolean | null;
    inboundCalls: number | null;
    outboundCalls: number | null;
    maxConcurrentCalls: number | null;
    qosMismatchCount: number | null;
  }>;
}): TelephonyIsolationResult {
  const { conversationsCount, agentLeg, externalLeg, signaling, affectedAgents, edges, trunks } = params;

  const externalTrunks = trunks.filter((t) => t.trunkType !== "EDGE");
  const downTrunks = externalTrunks.filter((t) => !t.inService || t.connected === false || !t.enabled);
  const saturatedTrunks = externalTrunks.filter((t) => {
    if (t.inboundCalls === null || t.outboundCalls === null || !t.maxConcurrentCalls) return false;
    return ((t.inboundCalls + t.outboundCalls) / t.maxConcurrentCalls) * 100 >= 90;
  });
  const qosTrunks = externalTrunks.filter((t) => (t.qosMismatchCount ?? 0) > 0);
  const criticalEdges = edges.filter((e) => e.status === "Crítico" || e.status === "Degradado");

  const evidence: string[] = [];
  const recommendedActions: string[] = [];

  if (criticalEdges.length > 0) {
    evidence.push(`Edges/Sites con alerta: ${criticalEdges.map((e) => `${e.name} (${e.status})`).join(", ")}`);
  }
  if (downTrunks.length > 0) {
    evidence.push(`Troncales fuera de servicio o desconectadas: ${downTrunks.map((t) => t.trunkName).join(", ")}`);
  }
  if (saturatedTrunks.length > 0) {
    evidence.push(`Troncales ≥90% ocupación: ${saturatedTrunks.map((t) => t.trunkName).join(", ")}`);
  }
  if (qosTrunks.length > 0) {
    evidence.push(`Discrepancias QoS en troncales: ${qosTrunks.map((t) => `${t.trunkName} (${t.qosMismatchCount})`).join(", ")}`);
  }
  if (agentLeg.sampleSessions > 0) {
    evidence.push(
      `Tramo Agente: MOS ${agentLeg.mosAverage ?? "—"} · Latencia ${agentLeg.latencyAvgMs ?? "—"} ms · Pérdida ${agentLeg.packetLossPercent ?? "—"}% (${agentLeg.sampleSessions} ses.)`
    );
  }
  if (externalLeg.sampleSessions > 0) {
    evidence.push(
      `Tramo Externo/Carrier: MOS ${externalLeg.mosAverage ?? "—"} · Latencia ${externalLeg.latencyAvgMs ?? "—"} ms · Pérdida ${externalLeg.packetLossPercent ?? "—"}% (${externalLeg.sampleSessions} ses.)`
    );
  }
  if (signaling.transportFailureCount > 0) {
    evidence.push(`Desconexiones transportFailure: ${signaling.transportFailureCount} (${signaling.transportFailurePercent ?? 0}%)`);
  }
  if (signaling.zeroRtpCallsCount > 0) {
    evidence.push(`Llamadas conectadas sin paquetes RTP (0 pkts): ${signaling.zeroRtpCallsCount} (${signaling.zeroRtpCallsPercent ?? 0}%)`);
  }
  if (signaling.pddP95Ms !== null) {
    evidence.push(`PDD promedio / P95: ${signaling.pddAvgMs ?? "—"} ms / ${signaling.pddP95Ms} ms`);
  }

  // 1) Critical Infra / Edge down
  if (edges.some((e) => e.status === "Crítico") || downTrunks.length > 0) {
    return {
      verdict: "EDGE_INFRA",
      severity: "Crítico",
      confidence: "Alta",
      title: "Falla de conectividad en Edge / Troncal SIP",
      summary: "Se detectaron Edges fuera de línea o troncales externas desconectadas/fuera de servicio.",
      evidence,
      recommendedActions: [
        "Verificar alcance SIP OPTIONS y túnel/SBC hacia el carrier en la troncal afectada.",
        "Revisar en Diagnóstico (SIP/PCAP) si las invitaciones reciben timeout 408 o no obtienen respuesta."
      ]
    };
  }

  if (conversationsCount === 0 && externalTrunks.length === 0) {
    return {
      verdict: "INSUFFICIENT_DATA",
      severity: "Sin datos",
      confidence: "Baja",
      title: "Sin tráfico de voz suficiente en la ventana",
      summary: "No hay suficientes llamadas recientes para correlacionar degradación por tramo.",
      evidence,
      recommendedActions: ["Ampliar la ventana de análisis a 6 horas o verificar actividad en colas."]
    };
  }

  const agentBad = agentLeg.status === "Crítico" || agentLeg.status === "Degradado";
  const extBad = externalLeg.status === "Crítico" || externalLeg.status === "Degradado";
  const highTransportOrZeroRtp =
    signaling.transportFailureCount >= 3 ||
    (signaling.transportFailurePercent ?? 0) >= 3 ||
    signaling.zeroRtpCallsCount >= 3 ||
    (signaling.zeroRtpCallsPercent ?? 0) >= 5;

  // 2) Transport / Firewall UDP / NAT pattern (without firewall visibility)
  if (highTransportOrZeroRtp && !saturatedTrunks.length && !(extBad && !agentBad)) {
    recommendedActions.push(
      "Solicitar al equipo de red/firewall revisar reglas UDP RTP (puertos 16384–32768 / rango TURN-WebRTC) y desactivar SIP ALG.",
      "Abrir un Conversation ID afectado en la pestaña Diagnóstico para validar si el BYE ocurre sin respuesta o sin audio."
    );
    return {
      verdict: "TRANSPORT_FIREWALL_NAT",
      severity: (signaling.transportFailurePercent ?? 0) >= 5 || signaling.zeroRtpCallsCount >= 5 ? "Crítico" : "Degradado",
      confidence: signaling.zeroRtpCallsCount >= 2 || signaling.transportFailureCount >= 3 ? "Alta" : "Media",
      title: "Posible bloqueo de transporte, NAT o Firewall perimetral",
      summary:
        "Se observan fallos de transporte (transportFailure) o llamadas establecidas sin recepción de paquetes RTP, patrón típico de inspección SIP ALG, NAT simétrico o puertos UDP bloqueados.",
      evidence,
      recommendedActions
    };
  }

  // 3) Isolated Agent / Home ISP / Workstation WebRTC issue
  if (agentBad && !extBad) {
    const concentrated = affectedAgents.length > 0 && affectedAgents.length <= 3;
    recommendedActions.push(
      concentrated
        ? `Aislar puesto/ISP de agente(s) específico(s): ${affectedAgents.slice(0, 3).map((a) => a.name).join(", ")}.`
        : "Validar conectividad WebRTC (TURN/STUN TCP 443/UDP 3478) o VPN corporativa de los agentes afectados.",
      "Verificar si el agente usa Wi-Fi saturado, VPN con split-tunnel ausente o extensión WebRTC sin acceso UDP."
    );
    return {
      verdict: "AGENT_ISP",
      severity: agentLeg.status === "Crítico" ? "Crítico" : "Degradado",
      confidence: concentrated ? "Alta" : "Media",
      title: concentrated
        ? "Degradación localizada en puesto / ISP de agente(s)"
        : "Degradación en tramo de Agentes (WebRTC / Red interna)",
      summary:
        "El tramo externo/carrier mantiene calidad saludable mientras la pérdida RTP, latencia o MOS caen únicamente del lado de los agentes.",
      evidence,
      recommendedActions
    };
  }

  // 4) Isolated Carrier / Trunk issue
  if (extBad || saturatedTrunks.length > 0 || qosTrunks.length > 0 || signaling.pddStatus === "Crítico") {
    recommendedActions.push(
      "Inspeccionar trazas SIP en la pestaña Diagnóstico para validar códigos 4xx/5xx/6xx del carrier o demora en 180/183.",
      "Si el PDD > 5 s o hay saturación ≥ 90%, escalar al proveedor SIP con Call-ID de muestra."
    );
    return {
      verdict: "CARRIER_TRUNK",
      severity:
        externalLeg.status === "Crítico" || saturatedTrunks.length > 0 || signaling.pddStatus === "Crítico"
          ? "Crítico"
          : "Degradado",
      confidence: !agentBad && extBad ? "Alta" : "Media",
      title: "Degradación o saturación en Carrier / Troncal SIP",
      summary:
        "Los síntomas de calidad RTP, PDD elevado, QoS mismatch o congestión de canales se concentran en el tramo externo hacia el carrier.",
      evidence,
      recommendedActions
    };
  }

  // 5) Mixed both legs degraded
  if (agentBad && extBad) {
    return {
      verdict: "MIXED",
      severity: agentLeg.status === "Crítico" || externalLeg.status === "Crítico" ? "Crítico" : "Degradado",
      confidence: "Media",
      title: "Degradación simultánea en ambos tramos (Agente y Carrier)",
      summary:
        "Tanto el tramo WebRTC de agentes como el tramo externo muestran degradación de medios; suele indicar enlace WAN/MPLS compartido o congestión en Edge.",
      evidence,
      recommendedActions: [
        "Comparar métricas por Edge en la tabla inferior para descartar un sitio único afectado.",
        "Revisar enlace WAN corporativo o gateway de salida común entre agentes y Edges."
      ]
    };
  }

  if (conversationsCount === 0) {
    return {
      verdict: "INSUFFICIENT_DATA",
      severity: "Sin datos",
      confidence: "Baja",
      title: "Sin llamadas recientes en la ventana",
      summary: "No se registraron conversaciones de voz recientes en la ventana seleccionada.",
      evidence,
      recommendedActions: ["Seleccionar ventana de 6 horas si el horario actual es de bajo tráfico."]
    };
  }

  return {
    verdict: "HEALTHY",
    severity: "Operativo",
    confidence: "Alta",
    title: "Telefonía, medios RTP y señalización operando con normalidad",
    summary:
      "Los tramos de agente y carrier mantienen MOS, latencia, pérdida RTP, PDD y tasas de desconexión dentro de umbrales operativos.",
    evidence,
    recommendedActions: []
  };
}
