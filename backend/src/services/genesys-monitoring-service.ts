import { AppError } from "../errors/app-error.js";
import { genesysRequest } from "./genesys-client.js";
import { getOrganizationCredentials } from "./organization-service.js";

interface PresenceSummary {
  available: number;
  onCall: number;
  onBreak: number;
  acw: number;
  onQueue: number;
  offQueue: number;
  interactingOffline: number;
  notResponding: number;
}

interface EdgeSummary {
  id?: string;
  name: string;
  status: "Operativo" | "Degradado" | "Crítico" | "Sin datos";
  region: string;
  onlineStatus?: string | null;
  statusCode?: string | null;
  architecture?: "Edge" | "BYOC Cloud Site";
}

export interface CriticalQueueSummary {
  queueId: string;
  name: string;
  waiting: number;
  longestWaitingSeconds: number;
  slaPercent: number | null;
  availableAgents: number;
  interactingAgents: number;
  onBreakAgents: number;
  acwAgents: number;
}

interface AnalyticsSummary {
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
  criticalQueues: CriticalQueueSummary[];
  mosAverage: number | null;
  latencyMs: number | null;
  packetLossPercent: number | null;
}

async function fetchPagedEntities<T>(
  organizationId: string,
  pathWithQuery: string,
  maxPages = 100,
  signal?: AbortSignal
): Promise<T[]> {
  const entities: T[] = [];
  const separator = pathWithQuery.includes("?") ? "&" : "?";

  for (let pageNumber = 1; pageNumber <= maxPages; pageNumber++) {
    const body = await genesysRequest<{ entities?: T[]; pageCount?: number }>(
      organizationId,
      `${pathWithQuery}${separator}pageNumber=${pageNumber}`,
      { signal }
    );
    entities.push(...(body.entities ?? []));
    if (!body.pageCount || pageNumber >= body.pageCount) break;
    if (pageNumber === maxPages) {
      throw new AppError(
        `La consulta de Genesys excedió el límite de ${maxPages} páginas; los resultados estarían incompletos.`,
        502,
        "GENESYS_RESULTS_TRUNCATED"
      );
    }
  }

  return entities;
}

export async function getRealPresence(organizationId: string, signal?: AbortSignal): Promise<PresenceSummary> {
  const users = await fetchPagedEntities<{
    presence?: { presenceDefinition?: { systemPresence?: string } };
    routingStatus?: { status?: string };
  }>(organizationId, "/api/v2/users?pageSize=500&expand=presence,routingStatus", 100, signal);

  const result: PresenceSummary = {
    available: 0,
    onCall: 0,
    onBreak: 0,
    acw: 0,
    onQueue: 0,
    offQueue: 0,
    interactingOffline: 0,
    notResponding: 0
  };
  for (const user of users) {
    const presence = user.presence?.presenceDefinition?.systemPresence?.toLocaleLowerCase();
    const routingStatus = user.routingStatus?.status?.toLocaleLowerCase();
    if (!routingStatus) continue;
    if (
      routingStatus === "idle" ||
      routingStatus === "interacting" ||
      routingStatus === "communicating" ||
      routingStatus === "not_responding" ||
      routingStatus === "after_call_work" ||
      routingStatus === "acw"
    ) {
      result.onQueue++;
    }
    if (routingStatus === "off_queue") result.offQueue++;
    if (presence?.includes("meal") || presence?.includes("break")) {
      result.onBreak++;
    } else if (
      routingStatus === "interacting" ||
      routingStatus === "communicating"
    ) {
      result.onCall++;
      if (presence === "offline") result.interactingOffline++;
    } else if (
      routingStatus === "after_call_work" ||
      routingStatus === "acw"
    ) {
      result.acw++;
    } else if (routingStatus === "not_responding") {
      result.notResponding++;
    } else if (routingStatus === "idle") {
      result.available++;
    }
  }
  return result;
}

function resolveEdgeStatus(edge: {
  state?: string;
  onlineStatus?: string;
  statusCode?: string;
}): EdgeSummary["status"] {
  const online = edge.onlineStatus?.toUpperCase();
  const statusCode = edge.statusCode?.toUpperCase();
  const state = edge.state?.toLowerCase();

  if (online === "OFFLINE" || statusCode === "OFFLINE" || statusCode === "ERROR") {
    return "Crítico";
  }
  if (statusCode === "WARNING" || (state && state !== "active")) {
    return "Degradado";
  }
  if (online === "ONLINE" || state === "active") {
    return "Operativo";
  }
  return "Sin datos";
}

export async function getRealEdges(organizationId: string, signal?: AbortSignal): Promise<EdgeSummary[]> {
  const [edges, credentials] = await Promise.all([
    fetchPagedEntities<{
      id?: string;
      name?: string;
      state?: string;
      onlineStatus?: string;
      statusCode?: string;
      site?: { name?: string };
    }>(organizationId, "/api/v2/telephony/providers/edges?pageSize=100", 100, signal),
    getOrganizationCredentials(organizationId)
  ]);

  const activeEdges = edges
    .filter((edge) => edge.state !== "deleted")
    .map((edge) => ({
      id: edge.id,
      name: edge.name ?? "Edge sin nombre",
      status: resolveEdgeStatus(edge),
      region: edge.site?.name ?? credentials?.region ?? "No especificada",
      onlineStatus: edge.onlineStatus ?? null,
      statusCode: edge.statusCode ?? null,
      architecture: "Edge" as const
    }));

  if (activeEdges.length > 0) {
    return activeEdges;
  }

  // BYOC Cloud / GCV orgs have no customer-managed Edge appliances; fall back to telephony sites.
  const sites = await fetchPagedEntities<{
    id?: string;
    name?: string;
    state?: string;
    location?: { name?: string };
  }>(organizationId, "/api/v2/telephony/providers/edges/sites?pageSize=100", 100, signal);

  return sites
    .filter((site) => site.state !== "deleted")
    .map((site) => ({
      id: site.id,
      name: `Site: ${site.name ?? "Sin nombre"}`,
      status: (site.state === "active" ? "Operativo" : site.state ? "Degradado" : "Sin datos") as EdgeSummary["status"],
      region: site.location?.name ?? credentials?.region ?? "No especificada",
      onlineStatus: site.state ?? null,
      statusCode: null,
      architecture: "BYOC Cloud Site" as const
    }));
}

interface ObservationMetricEntry {
  metric?: string;
  qualifier?: string;
  stats?: { count?: number; max?: number };
  observations?: Array<{ observationDate?: string }>;
}

interface ObservationResultEntry {
  group?: Record<string, unknown>;
  data?: ObservationMetricEntry[];
}

export async function getRealAnalytics(organizationId: string, signal?: AbortSignal): Promise<AnalyticsSummary> {
  const end = new Date();
  const start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
  const body = await genesysRequest<{
    results?: Array<{
      group?: Record<string, unknown>;
      data?: Array<{
        metrics?: Array<{
          metric?: string;
          stats?: Record<string, number> & { ratio?: number; numerator?: number; denominator?: number };
        }>;
      }>;
    }>;
  }>(organizationId, "/api/v2/analytics/conversations/aggregates/query", {
    method: "POST",
    signal,
    body: {
      interval: `${start.toISOString()}/${end.toISOString()}`,
      granularity: "P1D",
      groupBy: ["mediaType", "direction", "queueId"],
      metrics: ["nOffered", "nConnected", "tAnswered", "tAbandon", "tAcd", "oServiceLevel", "tHandle"]
    }
  });

  let offered = 0;
  let answered = 0;
  let abandoned = 0;
  let answerSum = 0;
  let answerCount = 0;
  let handleSum = 0;
  let handleCount = 0;
  let voiceServiceNumerator = 0;
  let voiceServiceDenominator = 0;
  let inbound = 0;
  let outbound = 0;
  const queueSlaMap = new Map<string, { numerator: number; denominator: number }>();

  for (const result of body.results ?? []) {
    const isVoice = result.group?.mediaType === "voice";
    const queueId = typeof result.group?.queueId === "string" ? result.group.queueId : "";
    const direction = typeof result.group?.direction === "string" ? result.group.direction : "";

    for (const data of result.data ?? []) {
      for (const metric of data.metrics ?? []) {
        const stats = metric.stats ?? {};
        if (isVoice && metric.metric === "nOffered") offered += stats.count ?? 0;
        if (isVoice && metric.metric === "nConnected") {
          const count = stats.count ?? 0;
          if (direction === "inbound") inbound += count;
          if (direction === "outbound") outbound += count;
        }
        if (isVoice && metric.metric === "tAnswered") {
          const count = stats.count ?? 0;
          answered += count;
          answerSum += stats.sum ?? 0;
          answerCount += count;
        }
        if (isVoice && metric.metric === "tAbandon") abandoned += stats.count ?? 0;
        if (isVoice && metric.metric === "tHandle") {
          handleSum += stats.sum ?? 0;
          handleCount += stats.count ?? 0;
        }
        if (isVoice && metric.metric === "oServiceLevel") {
          const num = stats.numerator ?? 0;
          const den = stats.denominator ?? 0;
          voiceServiceNumerator += num;
          voiceServiceDenominator += den;
          if (queueId && den > 0) {
            const existing = queueSlaMap.get(queueId) ?? { numerator: 0, denominator: 0 };
            existing.numerator += num;
            existing.denominator += den;
            queueSlaMap.set(queueId, existing);
          }
        }
      }
    }
  }

  let waiting = 0;
  let interacting = 0;
  let longestWaitingSeconds = 0;
  let criticalQueues: CriticalQueueSummary[] = [];
  let queueObservationsAvailable = false;
  let queueObservationsError: string | null = null;

  try {
    const queues = await fetchPagedEntities<{ id: string; name?: string }>(
      organizationId,
      "/api/v2/routing/queues?pageSize=100",
      100,
      signal
    );
    queueObservationsAvailable = true;
    const queueNames = new Map(queues.filter((q) => q.id).map((q) => [q.id, q.name ?? q.id]));
    const queueIds = [...queueNames.keys()];

    if (queueIds.length > 0) {
      const chunks: string[][] = [];
      for (let i = 0; i < queueIds.length; i += 50) {
        chunks.push(queueIds.slice(i, i + 50));
      }

      const chunkResponses = await Promise.all(
        chunks.map((chunk) =>
          genesysRequest<{ results?: ObservationResultEntry[] }>(
            organizationId,
            "/api/v2/analytics/queues/observations/query",
            {
              method: "POST",
              signal,
              body: {
                filter: {
                  type: "and",
                  clauses: [
                    {
                      type: "or",
                      predicates: chunk.map((queueId) => ({
                        dimension: "queueId",
                        operator: "matches",
                        value: queueId
                      }))
                    },
                    {
                      type: "or",
                      predicates: [
                        {
                          dimension: "mediaType",
                          operator: "matches",
                          value: "voice"
                        }
                      ]
                    }
                  ]
                },
                metrics: ["oWaiting", "oInteracting", "oUserRoutingStatuses"],
                detailMetrics: ["oWaiting"]
              }
            }
          )
        )
      );

      const nowMs = Date.now();
      const queueMetrics = new Map<string, CriticalQueueSummary>();

      for (const observations of chunkResponses) {
        for (const observation of observations.results ?? []) {
          if (observation.group?.mediaType !== "voice") continue;
          const queueId = typeof observation.group.queueId === "string" ? observation.group.queueId : "";
          if (!queueId) continue;

          const slaEntry = queueSlaMap.get(queueId);
          const slaPercent =
            slaEntry && slaEntry.denominator > 0
              ? Number(((slaEntry.numerator / slaEntry.denominator) * 100).toFixed(1))
              : null;

          const current = queueMetrics.get(queueId) ?? {
            queueId,
            name: queueNames.get(queueId) ?? queueId,
            waiting: 0,
            longestWaitingSeconds: 0,
            slaPercent,
            availableAgents: 0,
            interactingAgents: 0,
            onBreakAgents: 0,
            acwAgents: 0
          };

          let idleFromStatus = 0;
          let interactingFromStatus = 0;
          let hasRoutingStatuses = false;

          for (const metric of observation.data ?? []) {
            const count = metric.stats?.count ?? 0;
            if (metric.metric === "oWaiting") {
              waiting += count;
              current.waiting += count;
              let maxObsSeconds = 0;
              for (const detail of metric.observations ?? []) {
                if (detail.observationDate) {
                  const obsTime = Date.parse(detail.observationDate);
                  if (!Number.isNaN(obsTime)) {
                    maxObsSeconds = Math.max(maxObsSeconds, Math.max(0, Math.round((nowMs - obsTime) / 1000)));
                  }
                }
              }
              current.longestWaitingSeconds = Math.max(current.longestWaitingSeconds, maxObsSeconds);
              longestWaitingSeconds = Math.max(longestWaitingSeconds, maxObsSeconds);
            } else if (metric.metric === "oInteracting") {
              interacting += count;
              current.interactingAgents = Math.max(current.interactingAgents, count);
            } else if (metric.metric === "oUserRoutingStatuses") {
              hasRoutingStatuses = true;
              const qualifier = metric.qualifier?.toUpperCase() ?? "";
              if (qualifier === "IDLE") {
                idleFromStatus += count;
              } else if (qualifier === "INTERACTING" || qualifier === "COMMUNICATING") {
                interactingFromStatus += count;
              }
            }
          }

          if (hasRoutingStatuses) {
            current.availableAgents = idleFromStatus;
            current.interactingAgents = Math.max(current.interactingAgents, interactingFromStatus);
          }

          queueMetrics.set(queueId, current);
        }
      }

      criticalQueues = [...queueMetrics.values()]
        .filter(
          (queue) =>
            queue.waiting > 0 ||
            queue.interactingAgents > 0 ||
            queue.availableAgents > 0 ||
            queue.onBreakAgents > 0 ||
            queue.acwAgents > 0
        )
        .sort(
          (left, right) =>
            right.waiting - left.waiting ||
            right.longestWaitingSeconds - left.longestWaitingSeconds ||
            right.interactingAgents - left.interactingAgents ||
            right.availableAgents - left.availableAgents ||
            right.acwAgents - left.acwAgents ||
            right.onBreakAgents - left.onBreakAgents
        );
    }
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 429)) {
      throw error;
    }
    queueObservationsError =
      error instanceof AppError
        ? error.message
        : "No se pudieron consultar las observaciones de colas de Genesys Cloud.";
  }

  let inboundRealTime: number | null = null;
  let outboundRealTime: number | null = null;
  let realTimeCallsError: string | null = null;
  let realTimeCallsAvailable = false;
  let voiceQualityAvailable = false;
  let voiceQualityQuerySucceeded = false;
  let realTimeSampleSize = 0;
  let realTimeSampleTotal: number | null = 0;
  let realTimeSampleTruncated = false;
  let mosAverage: number | null = null;
  let latencyMs: number | null = null;
  let packetLossPercent: number | null = null;

  try {
    const now = new Date();
    const startWindow = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const interval2h = `${startWindow.toISOString()}/${now.toISOString()}`;
    const pageSize = 100;
    const maxActivePages = 10;
    const maxQualityPages = 2;

    type ConversationItem = {
      conversationEnd?: string | null;
      originatingDirection?: string;
      mediaStatsMinConversationMos?: number;
      participants?: Array<{
        sessions?: Array<{
          mediaType?: string;
          mediaEndpointStats?: Array<{
            minMos?: number;
            maxLatencyMs?: number;
            receivedPackets?: number;
            discardedPackets?: number;
          }>;
          segments?: Array<{ segmentEnd?: string | null }>;
        }>;
      }>;
    };

    const voiceSegmentFilter = [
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
    ];

    // 1) Active voice conversations (conversationEnd notExists) for exact real-time inbound/outbound counts
    const activeConversations: ConversationItem[] = [];
    let activeTotalHits: number | undefined;
    for (let pageNumber = 1; pageNumber <= maxActivePages; pageNumber++) {
      const page = await genesysRequest<{
        totalHits?: number;
        conversations?: ConversationItem[];
      }>(organizationId, "/api/v2/analytics/conversations/details/query", {
        method: "POST",
        signal,
        body: {
          interval: interval2h,
          order: "desc",
          orderBy: "conversationStart",
          paging: { pageSize, pageNumber },
          conversationFilters: [
            {
              type: "and",
              predicates: [
                {
                  type: "dimension",
                  dimension: "conversationEnd",
                  operator: "notExists"
                }
              ]
            }
          ],
          segmentFilters: voiceSegmentFilter
        }
      });

      const batch = page.conversations ?? [];
      activeTotalHits = page.totalHits ?? activeTotalHits;
      activeConversations.push(...batch);
      if (batch.length < pageSize || (page.totalHits !== undefined && activeConversations.length >= page.totalHits)) {
        break;
      }
    }

    const activeTruncated =
      activeTotalHits !== undefined
        ? activeTotalHits > activeConversations.length
        : activeConversations.length === pageSize * maxActivePages;
    realTimeCallsAvailable = !activeTruncated;
    if (activeTruncated) {
      realTimeCallsError =
        activeTotalHits === undefined
          ? `La consulta superó ${activeConversations.length} llamadas activas; no se puede presentar el conteo completo.`
          : `La consulta devolvió ${activeConversations.length} de ${activeTotalHits} llamadas activas.`;
    }

    let activeInbound = 0;
    let activeOutbound = 0;
    for (const conversation of activeConversations) {
      if (conversation.conversationEnd != null) continue;
      const hasActiveVoiceSegment = (conversation.participants ?? []).some((participant) =>
        (participant.sessions ?? []).some(
          (session) =>
            session.mediaType === "voice" &&
            (session.segments ?? []).some((segment) => segment.segmentEnd == null)
        )
      );
      if (!hasActiveVoiceSegment) continue;
      if (conversation.originatingDirection === "inbound") activeInbound++;
      if (conversation.originatingDirection === "outbound") activeOutbound++;
    }
    if (realTimeCallsAvailable) {
      inboundRealTime = activeInbound;
      outboundRealTime = activeOutbound;
    }

    // 2) Recent voice conversations (up to 200) for MOS / latency / packet loss quality metrics
    const qualityConversations: ConversationItem[] = [];
    let totalHits: number | undefined;
    for (let pageNumber = 1; pageNumber <= maxQualityPages; pageNumber++) {
      const page = await genesysRequest<{
        totalHits?: number;
        conversations?: ConversationItem[];
      }>(organizationId, "/api/v2/analytics/conversations/details/query", {
        method: "POST",
        signal,
        body: {
          interval: interval2h,
          order: "desc",
          orderBy: "conversationStart",
          paging: { pageSize, pageNumber },
          segmentFilters: voiceSegmentFilter
        }
      });

      const batch = page.conversations ?? [];
      totalHits = page.totalHits ?? totalHits;
      qualityConversations.push(...batch);
      if (batch.length < pageSize || (page.totalHits !== undefined && qualityConversations.length >= page.totalHits)) {
        break;
      }
    }

    voiceQualityQuerySucceeded = true;
    realTimeSampleSize = qualityConversations.length;
    realTimeSampleTruncated =
      totalHits !== undefined
        ? totalHits > qualityConversations.length
        : qualityConversations.length === pageSize * maxQualityPages;
    realTimeSampleTotal = totalHits ?? (realTimeSampleTruncated ? null : qualityConversations.length);

    const mosValues: number[] = [];
    const latencyValues: number[] = [];
    let totalReceivedPackets = 0;
    let totalDiscardedPackets = 0;

    for (const conversation of qualityConversations) {
      let hasEndpointMos = false;
      for (const participant of conversation.participants ?? []) {
        for (const session of participant.sessions ?? []) {
          for (const stat of session.mediaEndpointStats ?? []) {
            if (typeof stat.minMos === "number" && stat.minMos > 0) {
              mosValues.push(stat.minMos);
              hasEndpointMos = true;
            }
            if (typeof stat.maxLatencyMs === "number" && stat.maxLatencyMs >= 0) {
              latencyValues.push(stat.maxLatencyMs);
            }
            if (typeof stat.receivedPackets === "number" && stat.receivedPackets >= 0) {
              totalReceivedPackets += stat.receivedPackets;
            }
            if (typeof stat.discardedPackets === "number" && stat.discardedPackets >= 0) {
              totalDiscardedPackets += stat.discardedPackets;
            }
          }
        }
      }
      if (!hasEndpointMos && typeof conversation.mediaStatsMinConversationMos === "number" && conversation.mediaStatsMinConversationMos > 0) {
        mosValues.push(conversation.mediaStatsMinConversationMos);
      }
    }

    mosAverage =
      mosValues.length > 0
        ? Number((mosValues.reduce((a, b) => a + b, 0) / mosValues.length).toFixed(2))
        : null;
    latencyMs =
      latencyValues.length > 0
        ? Math.round(latencyValues.reduce((a, b) => a + b, 0) / latencyValues.length)
        : null;
    const totalPackets = totalReceivedPackets + totalDiscardedPackets;
    packetLossPercent =
      totalPackets > 0 ? Number(((totalDiscardedPackets / totalPackets) * 100).toFixed(2)) : null;
    voiceQualityAvailable = mosValues.length > 0 || latencyValues.length > 0 || totalPackets > 0;
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 429)) {
      throw error;
    }
    realTimeCallsAvailable = false;
    voiceQualityAvailable = false;
    voiceQualityQuerySucceeded = false;
    realTimeCallsError =
      error instanceof Error ? error.message : "Error desconocido consultando llamadas activas.";
  }

  return {
    offered,
    answered,
    abandoned,
    inbound,
    outbound,
    inboundRealTime,
    outboundRealTime,
    realTimeCallsError,
    serviceLevel:
      voiceServiceDenominator > 0
        ? Number(((voiceServiceNumerator / voiceServiceDenominator) * 100).toFixed(1))
        : null,
    averageAnswerSeconds: answerCount ? Math.round(answerSum / answerCount / 1000) : null,
    averageHandleSeconds: handleCount ? Math.round(handleSum / handleCount / 1000) : null,
    waiting,
    interacting,
    longestWaitingSeconds,
    queueObservationsAvailable,
    queueObservationsError,
    realTimeCallsAvailable,
    voiceQualityAvailable,
    voiceQualityQuerySucceeded,
    realTimeSampleSize,
    realTimeSampleTotal,
    realTimeSampleTruncated,
    serviceLevelNumerator: voiceServiceNumerator,
    serviceLevelDenominator: voiceServiceDenominator,
    criticalQueues,
    mosAverage,
    latencyMs,
    packetLossPercent
  };
}
