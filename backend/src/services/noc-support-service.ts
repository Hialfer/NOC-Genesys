import { readFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config/env.js";
import { AppError } from "../errors/app-error.js";
import { genesysRequest } from "./genesys-client.js";

export interface RunbookOrganization {
  runbooks: Array<{ title: string; trigger: string; steps: string[] }>;
  escalation: {
    technicalContacts: string[];
    sipProvider?: string;
    supportAccountId?: string;
    notes?: string;
  };
}

const CONVERSATION_ID_PATTERN = /^[a-zA-Z0-9-]{8,128}$/;

function maskIdentifier(value: string | null): string | null {
  if (!value || !config.maskPii) return value;
  const trimmed = value.trim();
  if (trimmed.length <= 4) return "****";
  return `${"*".repeat(Math.min(8, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

export async function getRunbooks(organizationId: string): Promise<RunbookOrganization> {
  const candidates = [
    ...(config.runbooksFile ? [config.runbooksFile] : []),
    path.join("C:\\Proyectos", "runbooks.json"),
    path.resolve(process.cwd(), "..", "data", "runbooks.example.json"),
    path.resolve(process.cwd(), "data", "runbooks.example.json")
  ];

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(await readFile(candidate, "utf8")) as {
        organizaciones?: Record<string, RunbookOrganization>;
        organizations?: Record<string, RunbookOrganization>;
      };
      const configured = parsed.organizaciones?.[organizationId] ?? parsed.organizations?.[organizationId];
      if (configured) return configured;
    } catch {
      // Intenta la siguiente fuente local disponible.
    }
  }

  return {
    runbooks: [
      {
        title: "Caída de troncal SIP",
        trigger: "Trunk degradado o desconectado",
        steps: [
          "Confirmar estado del trunk y Edge",
          "Validar conectividad y rutas",
          "Activar el enlace alterno si está aprobado"
        ]
      },
      {
        title: "Fallo de Data Action",
        trigger: "Errores 429/5xx o timeout",
        steps: [
          "Revisar integración y logs",
          "Validar credenciales y límites",
          "Activar contingencia documentada"
        ]
      }
    ],
    escalation: {
      technicalContacts: ["Pendiente de configurar C:\\Proyectos\\runbooks.json"],
      notes: "Archivo de runbooks no encontrado o sin configuración para esta organización."
    }
  };
}

export interface SipTraceMessage {
  id: string;
  method: string;
  label: string;
  isResponse: boolean;
  direction: "inbound_to_genesys" | "outbound_from_genesys";
  fromUser: string | null;
  toUser: string | null;
  ruri: string | null;
  callId: string | null;
  cseq: string | null;
  userAgent: string | null;
}

export interface ConversationRecordingChannel {
  channel: string;
  label: string;
  mediaUri: string;
}

export interface ConversationRecording {
  id: string;
  fileState: string | null;
  media: string | null;
  mediaSubtype: string | null;
  startTime: string | null;
  endTime: string | null;
  durationSeconds: number | null;
  recordingErrorStatus: string | null;
  channels: ConversationRecordingChannel[];
}

export interface ConversationDiagnosis {
  conversationId: string;
  source: "Genesys Cloud";
  conversationStart: string | null;
  conversationEnd: string | null;
  originatingDirection: string | null;
  divisionIds: string[];
  minMos: number | null;
  minRFactor: number | null;
  queues: string[];
  participants: Array<{
    name: string;
    type: string;
    participantId: string | null;
    sessions: Array<{
      sessionId: string | null;
      direction: string | null;
      mediaType: string | null;
      provider: string | null;
      ani: string | null;
      dnis: string | null;
      remoteName: string | null;
      minMos: number | null;
      minRFactor: number | null;
      maxLatencyMs: number | null;
      codecs: string[];
      segments: Array<{
        segmentType: string;
        start: string | null;
        end: string | null;
        queueId: string | null;
        disconnectType: string | null;
        wrapUpCode: string | null;
      }>;
    }>;
  }>;
  durationSeconds: number | null;
  architectFlow: string | null;
  disconnect: {
    reason: string | null;
    sipCode: number | null;
    party: string | null;
  };
  sipTrace: {
    available: boolean;
    error: string | null;
    messages: SipTraceMessage[];
  };
  recordings: {
    available: boolean;
    pending: boolean;
    error: string | null;
    items: ConversationRecording[];
  };
  rawAvailable: boolean;
}

const SIP_STATUS_LABELS: Record<string, string> = {
  "100": "100 Trying",
  "180": "180 Ringing",
  "183": "183 Session Progress",
  "200": "200 OK",
  "202": "202 Accepted",
  "400": "400 Bad Request",
  "401": "401 Unauthorized",
  "403": "403 Forbidden",
  "404": "404 Not Found",
  "407": "407 Proxy Auth Required",
  "408": "408 Request Timeout",
  "480": "480 Temporarily Unavailable",
  "486": "486 Busy Here",
  "487": "487 Request Terminated",
  "488": "488 Not Acceptable Here",
  "500": "500 Server Internal Error",
  "502": "502 Bad Gateway",
  "503": "503 Service Unavailable",
  "504": "504 Server Time-out",
  "603": "603 Decline"
};

function isGenesysUserAgent(userAgent: string | null): boolean {
  if (!userAgent) return false;
  return /genesys|purecloud|inin/i.test(userAgent);
}

async function fetchSipTrace(
  organizationId: string,
  conversationId: string,
  startDate: string | null,
  endDate: string | null
): Promise<ConversationDiagnosis["sipTrace"]> {
  const startMs = startDate ? Date.parse(startDate) : Date.now() - 24 * 60 * 60 * 1000;
  const endMs = endDate ? Date.parse(endDate) : Date.now();
  const dateStart = new Date((Number.isNaN(startMs) ? Date.now() - 3_600_000 : startMs) - 60_000).toISOString();
  const dateEnd = new Date((Number.isNaN(endMs) ? Date.now() : endMs) + 60_000).toISOString();

  try {
    const res = await genesysRequest<{ data?: Array<Record<string, unknown>> }>(
      organizationId,
      `/api/v2/telephony/siptraces?conversationId=${encodeURIComponent(conversationId)}&dateStart=${encodeURIComponent(dateStart)}&dateEnd=${encodeURIComponent(dateEnd)}`
    );

    const rawList = Array.isArray(res.data) ? res.data : [];
    const requestDirectionByCseq = new Map<string, "inbound_to_genesys" | "outbound_from_genesys">();

    const messages: SipTraceMessage[] = rawList.map((entry, idx) => {
      const method = typeof entry.method === "string" ? entry.method.trim() : "SIP";
      const isResponse = /^\d{3}$/.test(method);
      const userAgent = typeof entry.userAgent === "string" && entry.userAgent.trim() ? entry.userAgent.trim() : null;
      const callId = typeof entry.callid === "string" && entry.callid.trim() ? entry.callid.trim() : null;
      const cseq = typeof entry.cseq === "string" && entry.cseq.trim() ? entry.cseq.trim() : null;
      const ruriUser = typeof entry.ruriUser === "string" ? entry.ruriUser.trim() : "";
      const ruriDomain = typeof entry.ruriDomain === "string" ? entry.ruriDomain.trim() : "";
      const ruri = ruriUser && ruriDomain ? `${ruriUser}@${ruriDomain}` : ruriDomain || ruriUser || null;
      const cseqKey = `${callId ?? ""}:${cseq ?? ""}`;

      let direction: "inbound_to_genesys" | "outbound_from_genesys";
      if (!isResponse) {
        direction = isGenesysUserAgent(userAgent) ? "outbound_from_genesys" : "inbound_to_genesys";
        requestDirectionByCseq.set(cseqKey, direction);
      } else if (userAgent) {
        direction = isGenesysUserAgent(userAgent) ? "outbound_from_genesys" : "inbound_to_genesys";
      } else {
        const reqDir = requestDirectionByCseq.get(cseqKey);
        direction = reqDir === "outbound_from_genesys" ? "inbound_to_genesys" : "outbound_from_genesys";
      }

      return {
        id: typeof entry.id === "string" ? entry.id : String(idx),
        method,
        label: isResponse ? (SIP_STATUS_LABELS[method] ?? `SIP ${method}`) : method,
        isResponse,
        direction,
        fromUser: maskIdentifier(typeof entry.fromUser === "string" && entry.fromUser.trim() ? entry.fromUser.trim() : null),
        toUser: maskIdentifier(typeof entry.toUser === "string" && entry.toUser.trim() ? entry.toUser.trim() : null),
        ruri,
        callId,
        cseq,
        userAgent
      };
    });

    return { available: true, error: null, messages };
  } catch (error) {
    return {
      available: false,
      error: error instanceof Error ? error.message : "No se pudieron consultar las trazas SIP.",
      messages: []
    };
  }
}

function extractRecordingChannels(mediaUris: unknown): ConversationRecordingChannel[] {
  if (!mediaUris || typeof mediaUris !== "object") return [];
  const entries = Object.entries(mediaUris as Record<string, unknown>);
  const channels: ConversationRecordingChannel[] = [];

  for (const [channel, rawValue] of entries) {
    if (!rawValue || typeof rawValue !== "object") continue;
    const record = rawValue as Record<string, unknown>;
    const uri =
      typeof record.mediaUri === "string" && record.mediaUri.trim()
        ? record.mediaUri.trim()
        : typeof record.uri === "string" && record.uri.trim()
          ? record.uri.trim()
          : null;
    if (!uri) continue;

    const label =
      channel === "S"
        ? "Audio combinado (Estéreo)"
        : channel === "0"
          ? "Canal 0 (Cliente / Externo)"
          : channel === "1"
            ? "Canal 1 (Agente / Interno)"
            : `Canal ${channel}`;
    channels.push({ channel, label, mediaUri: uri });
  }

  return channels;
}

async function fetchConversationRecordings(
  organizationId: string,
  conversationId: string
): Promise<ConversationDiagnosis["recordings"]> {
  try {
    const endpoint = `/api/v2/conversations/${encodeURIComponent(conversationId)}/recordings?formatId=MP3&maxWaitMs=5000`;
    let raw = await genesysRequest<unknown>(organizationId, endpoint);

    if (!Array.isArray(raw)) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      raw = await genesysRequest<unknown>(organizationId, endpoint);
    }

    if (!Array.isArray(raw)) {
      return { available: true, pending: true, error: null, items: [] };
    }

    const items = await Promise.all(
      (raw as Array<Record<string, unknown>>).map(async (entry) => {
        const id = typeof entry.id === "string" ? entry.id : "";
        const fileState = typeof entry.fileState === "string" ? entry.fileState : null;
        let channels = extractRecordingChannels(entry.mediaUris);

        if (channels.length === 0 && id && fileState === "AVAILABLE") {
          try {
            const detail = await genesysRequest<Record<string, unknown>>(
              organizationId,
              `/api/v2/conversations/${encodeURIComponent(conversationId)}/recordings/${encodeURIComponent(id)}?formatId=MP3&download=true`
            );
            channels = extractRecordingChannels(detail.mediaUris);
          } catch {
            // Keep metadata even if detailed URI fetch fails
          }
        }

        const startTime = typeof entry.startTime === "string" ? entry.startTime : null;
        const endTime = typeof entry.endTime === "string" ? entry.endTime : null;
        const durationSeconds =
          startTime && endTime
            ? Math.max(0, Math.round((new Date(endTime).getTime() - new Date(startTime).getTime()) / 1000))
            : null;

        return {
          id,
          fileState,
          media: typeof entry.media === "string" ? entry.media : null,
          mediaSubtype: typeof entry.mediaSubtype === "string" ? entry.mediaSubtype : null,
          startTime,
          endTime,
          durationSeconds,
          recordingErrorStatus:
            typeof entry.recordingErrorStatus === "string" ? entry.recordingErrorStatus : null,
          channels
        };
      })
    );

    return {
      available: true,
      pending: false,
      error: null,
      items: items.filter((item) => item.id)
    };
  } catch (error) {
    if (error instanceof AppError) {
      if (error.statusCode === 404) {
        return { available: true, pending: false, error: null, items: [] };
      }
      if (error.statusCode === 403) {
        return {
          available: false,
          pending: false,
          error: "Sin permisos en Genesys Cloud para consultar grabaciones (recording:recording:view).",
          items: []
        };
      }
    }
    return {
      available: false,
      pending: false,
      error: error instanceof Error ? error.message : "No se pudieron consultar las grabaciones.",
      items: []
    };
  }
}

export async function diagnoseConversation(
  organizationId: string,
  conversationId: string
): Promise<ConversationDiagnosis> {
  if (!CONVERSATION_ID_PATTERN.test(conversationId)) {
    throw new AppError("Formato de Conversation ID inválido.", 400, "INVALID_CONVERSATION_ID");
  }

  let details: Record<string, unknown>;
  try {
    details = await genesysRequest<Record<string, unknown>>(
      organizationId,
      `/api/v2/analytics/conversations/${encodeURIComponent(conversationId)}/details`
    );
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 404) {
      throw new AppError("Conversation ID no encontrado.", 404, "CONVERSATION_NOT_FOUND");
    }
    throw error;
  }

  const participants = Array.isArray(details.participants)
    ? (details.participants as Array<Record<string, unknown>>)
    : [];
  const segments = participants.flatMap((participant) =>
    Array.isArray(participant.sessions)
      ? (participant.sessions as Array<Record<string, unknown>>).flatMap((session) =>
          Array.isArray(session.segments) ? (session.segments as Array<Record<string, unknown>>) : []
        )
      : []
  );
  const disconnectSegment = segments.find(
    (segment) => segment.disconnectType || segment.disconnectReason || segment.sipResponseCode
  );
  const flows = segments
    .map((segment) => segment.flowId)
    .filter((flow): flow is string => typeof flow === "string");
  const queueIds = [
    ...new Set(
      segments
        .map((segment) => segment.queueId)
        .filter((queueId): queueId is string => typeof queueId === "string")
    )
  ];

  const startDate = typeof details.conversationStart === "string" ? details.conversationStart : null;
  const endDate = typeof details.conversationEnd === "string" ? details.conversationEnd : null;
  const [queueNames, sipTrace, recordings] = await Promise.all([
    Promise.all(
      queueIds.slice(0, 15).map(async (queueId) => {
        try {
          const queue = await genesysRequest<{ name?: string }>(
            organizationId,
            `/api/v2/routing/queues/${encodeURIComponent(queueId)}`
          );
          return queue.name ?? queueId;
        } catch {
          return queueId;
        }
      })
    ),
    fetchSipTrace(organizationId, conversationId, startDate, endDate),
    fetchConversationRecordings(organizationId, conversationId)
  ]);

  const duration =
    startDate && endDate
      ? Math.max(0, Math.round((new Date(endDate).getTime() - new Date(startDate).getTime()) / 1000))
      : null;

  return {
    conversationId,
    source: "Genesys Cloud",
    conversationStart: startDate,
    conversationEnd: endDate,
    originatingDirection:
      typeof details.originatingDirection === "string" ? details.originatingDirection : null,
    divisionIds: Array.isArray(details.divisionIds)
      ? (details.divisionIds as unknown[]).map(String)
      : [],
    minMos:
      typeof details.mediaStatsMinConversationMos === "number"
        ? details.mediaStatsMinConversationMos
        : null,
    minRFactor:
      typeof details.mediaStatsMinConversationRFactor === "number"
        ? details.mediaStatsMinConversationRFactor
        : null,
    queues: queueNames.length ? queueNames : queueIds,
    participants: participants.map((participant) => {
      const sessions = Array.isArray(participant.sessions)
        ? (participant.sessions as Array<Record<string, unknown>>)
        : [];
      return {
        name:
          typeof participant.participantName === "string"
            ? participant.participantName
            : typeof participant.name === "string"
              ? participant.name
              : typeof participant.userId === "string"
                ? participant.userId
                : "Participante",
        type: typeof participant.purpose === "string" ? participant.purpose : "Desconocido",
        participantId: typeof participant.participantId === "string" ? participant.participantId : null,
        sessions: sessions.map((session) => {
          const endpointStats = Array.isArray(session.mediaEndpointStats)
            ? (session.mediaEndpointStats as Array<Record<string, unknown>>)
            : [];
          const primaryStats = endpointStats[0] ?? {};
          const sessionSegments = Array.isArray(session.segments)
            ? (session.segments as Array<Record<string, unknown>>)
            : [];
          return {
            sessionId: typeof session.sessionId === "string" ? session.sessionId : null,
            direction: typeof session.direction === "string" ? session.direction : null,
            mediaType: typeof session.mediaType === "string" ? session.mediaType : null,
            provider: typeof session.provider === "string" ? session.provider : null,
            ani: maskIdentifier(typeof session.ani === "string" ? session.ani : null),
            dnis: maskIdentifier(typeof session.dnis === "string" ? session.dnis : null),
            remoteName:
              typeof session.remoteNameDisplayable === "string"
                ? session.remoteNameDisplayable
                : null,
            minMos: typeof primaryStats.minMos === "number" ? primaryStats.minMos : null,
            minRFactor:
              typeof primaryStats.minRFactor === "number" ? primaryStats.minRFactor : null,
            maxLatencyMs:
              typeof primaryStats.maxLatencyMs === "number" ? primaryStats.maxLatencyMs : null,
            codecs: Array.isArray(primaryStats.codecs)
              ? (primaryStats.codecs as unknown[]).map(String)
              : [],
            segments: sessionSegments.map((segment) => ({
              segmentType: typeof segment.segmentType === "string" ? segment.segmentType : "Desconocido",
              start: typeof segment.segmentStart === "string" ? segment.segmentStart : null,
              end: typeof segment.segmentEnd === "string" ? segment.segmentEnd : null,
              queueId: typeof segment.queueId === "string" ? segment.queueId : null,
              disconnectType:
                typeof segment.disconnectType === "string" ? segment.disconnectType : null,
              wrapUpCode: typeof segment.wrapUpCode === "string" ? segment.wrapUpCode : null
            }))
          };
        })
      };
    }),
    durationSeconds: duration,
    architectFlow: flows[0] ?? null,
    disconnect: {
      reason:
        typeof disconnectSegment?.disconnectReason === "string"
          ? disconnectSegment.disconnectReason
          : typeof disconnectSegment?.disconnectType === "string"
            ? disconnectSegment.disconnectType
            : null,
      sipCode:
        typeof disconnectSegment?.sipResponseCode === "number"
          ? disconnectSegment.sipResponseCode
          : null,
      party: typeof disconnectSegment?.disconnectBy === "string" ? disconnectSegment.disconnectBy : null
    },
    sipTrace,
    recordings,
    rawAvailable: true
  };
}
