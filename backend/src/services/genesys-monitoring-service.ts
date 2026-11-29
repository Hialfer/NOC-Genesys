import { AppError } from "../errors/app-error.js";
import { genesysRequest } from "./genesys-client.js";
import { getOrganizationCredentials } from "./organization-service.js";

interface PresenceSummary {
  available: number;
  onCall: number;
  onBreak: number;
  acw: number;
}

interface EdgeSummary {
  name: string;
  status: "Operativo" | "Degradado" | "Crítico" | "Sin datos";
  region: string;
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
  averageAnswerSeconds: number;
  averageHandleSeconds: number;
  waiting: number;
  interacting: number;
  longestWaitingSeconds: number;
  criticalQueues: CriticalQueueSummary[];
  mosAverage: number | null;
  latencyMs: number | null;
  packetLossPercent: number | null;
}

async function fetchPagedEntities<T>(
  organizationId: string,
  pathWithQuery: string,
  maxPages = 5
): Promise<T[]> {
  const entities: T[] = [];
  const separator = pathWithQuery.includes("?") ? "&" : "?";

  for (let pageNumber = 1; pageNumber <= maxPages; pageNumber++) {
    const body = await genesysRequest<{ entities?: T[]; pageCount?: number }>(
      organizationId,
      `${pathWithQuery}${separator}pageNumber=${pageNumber}`
    );
    entities.push(...(body.entities ?? []));
    if (!body.pageCount || pageNumber >= body.pageCount) break;
  }

  return entities;
}

export async function getRealPresence(organizationId: string): Promise<PresenceSummary> {
  const users = await fetchPagedEntities<{
    presence?: { presenceDefinition?: { systemPresence?: string } };
    routingStatus?: { status?: string };
  }>(organizationId, "/api/v2/users?pageSize=500&expand=presence,routingStatus", 6);

  const result: PresenceSummary = { available: 0, onCall: 0, onBreak: 0, acw: 0 };
  for (const user of users) {
    const presence = user.presence?.presenceDefinition?.systemPresence?.toLocaleLowerCase();
    const routingStatus = user.routingStatus?.status?.toLocaleLowerCase();
    if (presence?.includes("meal") || presence?.includes("break") || presence?.includes("away")) {
      result.onBreak++;
    } else if (
      routingStatus === "interacting" ||
      routingStatus === "communicating" ||
      presence?.includes("communicating")
    ) {
      result.onCall++;
    } else if (
      routingStatus === "not responding" ||
      routingStatus === "after_call_work" ||
      routingStatus === "acw"
    ) {
      result.acw++;
    } else if (routingStatus === "idle" || (presence === "available" && routingStatus !== "off_queue")) {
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

export async function getRealEdges(organizationId: string): Promise<EdgeSummary[]> {
  const [edges, credentials] = await Promise.all([
    fetchPagedEntities<{
      name?: string;
      state?: string;
      onlineStatus?: string;
      statusCode?: string;
      site?: { name?: string };
    }>(organizationId, "/api/v2/telephony/providers/edges?pageSize=100", 5),
    getOrganizationCredentials(organizationId)
  ]);

  const activeEdges = edges
    .filter((edge) => edge.state !== "deleted")
    .map((edge) => ({
      name: edge.name ?? "Edge sin nombre",
      status: resolveEdgeStatus(edge),
      region: edge.site?.name ?? credentials?.region ?? "No especificada"
    }));

  if (activeEdges.length > 0) {
    return activeEdges;
  }

  // BYOC Cloud / GCV orgs have no customer-managed Edge appliances; fall back to telephony sites.
  const sites = await fetchPagedEntities<{
    name?: string;
    state?: string;
    location?: { name?: string };
  }>(organizationId, "/api/v2/telephony/providers/edges/sites?pageSize=100", 5);

  return sites
    .filter((site) => site.state !== "deleted")
    .map((site) => ({
      name: `Site: ${site.name ?? "Sin nombre"}`,
      status: site.state === "active" ? "Operativo" : site.state ? "Degradado" : "Sin datos",
      region: site.location?.name ?? credentials?.region ?? "No especificada"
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

export async function getRealAnalytics(organizationId: string): Promise<AnalyticsSummary> {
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

  try {
    const queues = await fetchPagedEntities<{ id: string; name?: string }>(
      organizationId,
      "/api/v2/routing/queues?pageSize=100",
      5
    );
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
        .filter((queue) => queue.waiting > 0 || queue.interactingAgents > 0)
        .sort(
          (left, right) =>
            right.waiting - left.waiting ||
            right.longestWaitingSeconds - left.longestWaitingSeconds ||
            right.interactingAgents - left.interactingAgents
        );
    }
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 429)) {
      throw error;
    }
    // Queue observations son opcionales si solo faltan permisos (403) en colas.
  }

  let inboundRealTime: number | null = null;
  let outboundRealTime: number | null = null;
  let realTimeCallsError: string | null = null;
  let mosAverage: number | null = null;
  let latencyMs: number | null = null;
  let packetLossPercent: number | null = null;

  try {
    const now = new Date();
    const startWindow = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const pageSize = 100;
    const maxDetailPages = 3;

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

    const allConversations: ConversationItem[] = [];
    for (let pageNumber = 1; pageNumber <= maxDetailPages; pageNumber++) {
      const page = await genesysRequest<{
        totalHits?: number;
        conversations?: ConversationItem[];
      }>(organizationId, "/api/v2/analytics/conversations/details/query", {
        method: "POST",
        body: {
          interval: `${startWindow.toISOString()}/${now.toISOString()}`,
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
      allConversations.push(...batch);
      if (batch.length < pageSize || (page.totalHits !== undefined && allConversations.length >= page.totalHits)) {
        break;
      }
    }

    let activeInbound = 0;
    let activeOutbound = 0;
    const mosValues: number[] = [];
    const latencyValues: number[] = [];
    let totalReceivedPackets = 0;
    let totalDiscardedPackets = 0;

    for (const conversation of allConversations) {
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

    inboundRealTime = activeInbound;
    outboundRealTime = activeOutbound;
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
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 429)) {
      throw error;
    }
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
    averageAnswerSeconds: answerCount ? Math.round(answerSum / answerCount / 1000) : 0,
    averageHandleSeconds: handleCount ? Math.round(handleSum / handleCount / 1000) : 0,
    waiting,
    interacting,
    longestWaitingSeconds,
    criticalQueues,
    mosAverage,
    latencyMs,
    packetLossPercent
  };
}
