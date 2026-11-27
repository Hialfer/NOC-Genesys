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
  rawAvailable: boolean;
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

  const queueNames = await Promise.all(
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
  );

  const startDate = typeof details.conversationStart === "string" ? details.conversationStart : null;
  const endDate = typeof details.conversationEnd === "string" ? details.conversationEnd : null;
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
    rawAvailable: true
  };
}
