export interface ConversationIntentAnalysisRow {
  conversationId: string;
  sessionId: string;
  utterance: string;
  intentName: string;
  intentConfidence: string;
  intentStatus: string;
  handoffStatus: string;
  handoffEvidence: string;
}

export interface ConversationIntentAnalysis {
  rows: ConversationIntentAnalysisRow[];
  intentBreakdown: Array<{
    intentName: string;
    utteranceCount: number;
    handoffSessionCount: number;
  }>;
  conversationCount: number;
  sessionCount: number;
  matchedIntentCount: number;
  handoffSessionCount: number;
}

interface IntentReference {
  name: string;
  utterances: string[];
}

interface HandoffSignal {
  failed: boolean;
  evidence: string;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeHeader(value: string): string {
  return normalizeText(value).replaceAll(" ", "");
}

function cellText(value: unknown): string {
  if (value == null) return "";
  return String(value).trim();
}

function findHeader(
  headers: string[],
  aliases: string[]
): string | undefined {
  const normalizedAliases = new Set(aliases.map(normalizeHeader));
  return headers.find((header) => normalizedAliases.has(normalizeHeader(header)));
}

function pairKey(conversationId: string, sessionId: string): string {
  return `${conversationId}\u0000${sessionId}`;
}

function handoffSignal(record: Record<string, unknown>, operationHeaders: string[]): HandoffSignal | null {
  const transferPattern = /transfer|handoff|escalat|agent|asesor|cola|queue|acd/i;
  const failurePattern = /\bfail(?:ed|ure)?\b|\berror\b|\btimeout\b|\bcancel(?:led|ed)?\b|fallid|fallo/i;
  const transferEvidence = operationHeaders
    .map((header) => ({ header, value: cellText(record[header]) }))
    .filter(({ value }) => value && transferPattern.test(value));
  if (!transferEvidence.length) return null;

  const failed = operationHeaders.some((header) => {
    const normalized = normalizeHeader(header);
    return (
      /(status|outcome)$/.test(normalized) &&
      failurePattern.test(cellText(record[header]))
    );
  });
  return {
    failed,
    evidence: transferEvidence
      .map(({ header, value }) => `${header}: ${value}`)
      .join(" | ")
      .slice(0, 240)
  };
}

export function analyzeConversationExport(
  records: Array<Record<string, unknown>>,
  intents: IntentReference[]
): ConversationIntentAnalysis {
  if (!records.length) {
    throw new Error("El archivo no contiene filas de conversaciones.");
  }

  const headers = Object.keys(records[0]);
  const conversationHeader = findHeader(headers, ["Conversation ID", "ConversationId"]);
  const sessionHeader = findHeader(headers, ["Session ID", "SessionId"]);
  const utteranceHeader = findHeader(headers, ["Utterance", "Utterante", "Utterence"]);
  const intentHeader = findHeader(headers, ["Intent", "Intent Name", "Recognized Intent"]);
  const confidenceHeader = findHeader(headers, ["Intent Confidence", "Confidence"]);

  if (!conversationHeader || !sessionHeader || !utteranceHeader) {
    throw new Error(
      "No se encontraron las columnas requeridas: Conversation ID, Session ID y Utterance."
    );
  }

  const operationHeaders = headers.filter((header) =>
    /^(askaction|flowinvocation|toolcall|dataaction)/i.test(normalizeHeader(header))
  );
  const recordsBySession = new Map<string, HandoffSignal[]>();

  for (const record of records) {
    const conversationId = cellText(record[conversationHeader]);
    const sessionId = cellText(record[sessionHeader]);
    const signal = handoffSignal(record, operationHeaders);
    if (!signal || !conversationId || !sessionId) continue;

    const key = pairKey(conversationId, sessionId);
    const signals = recordsBySession.get(key) ?? [];
    signals.push(signal);
    recordsBySession.set(key, signals);
  }

  const analysisRows: ConversationIntentAnalysisRow[] = [];

  for (const record of records) {
    const conversationId = cellText(record[conversationHeader]);
    const sessionId = cellText(record[sessionHeader]);
    const utterance = cellText(record[utteranceHeader]);
    if (!utterance) continue;

    const recordedIntent = intentHeader ? cellText(record[intentHeader]) : "";
    const normalizedRecordedIntent = normalizeText(recordedIntent);
    const configuredIntent = intents.find(
      (intent) => normalizeText(intent.name) === normalizedRecordedIntent
    );
    const exactMatches = intents.filter((intent) =>
      intent.utterances.some((sample) => normalizeText(sample) === normalizeText(utterance))
    );

    let intentName = recordedIntent;
    let intentStatus: string;

    if (recordedIntent) {
      if (!configuredIntent) {
        intentStatus = "Intent del export no está en el flujo";
      } else if (
        configuredIntent.utterances.some(
          (sample) => normalizeText(sample) === normalizeText(utterance)
        )
      ) {
        intentName = configuredIntent.name;
        intentStatus = "Intent y utterance coinciden exactamente";
      } else {
        intentName = configuredIntent.name;
        intentStatus = "Intent válido; utterance sin coincidencia exacta";
      }
    } else if (exactMatches.length === 1) {
      intentName = exactMatches[0].name;
      intentStatus = "Sugerido por coincidencia exacta; validar";
    } else if (exactMatches.length > 1) {
      intentName = exactMatches.map((intent) => intent.name).join(" / ");
      intentStatus = "Coincidencia ambigua entre intenciones";
    } else {
      intentName = "Sin identificar";
      intentStatus = "Sin coincidencia exacta en el flujo";
    }

    const pairSignals =
      conversationId && sessionId
        ? recordsBySession.get(pairKey(conversationId, sessionId)) ?? []
        : [];
    const rowSignal = handoffSignal(record, operationHeaders);
    const signals = pairSignals.length ? pairSignals : rowSignal ? [rowSignal] : [];
    const successfulSignal = signals.find((signal) => !signal.failed);
    const failedSignal = signals.find((signal) => signal.failed);
    const handoffSignalForRow = successfulSignal ?? failedSignal;

    analysisRows.push({
      conversationId,
      sessionId,
      utterance,
      intentName,
      intentConfidence: confidenceHeader ? cellText(record[confidenceHeader]) : "",
      intentStatus,
      handoffStatus: successfulSignal
        ? "Paso a asesor detectado"
        : failedSignal
          ? "Señal de transferencia fallida"
          : "Sin señal de paso a asesor",
      handoffEvidence: handoffSignalForRow?.evidence ?? ""
    });
  }

  const conversationIds = new Set(
    analysisRows.map((row) => row.conversationId).filter(Boolean)
  );
  const sessionIds = new Set(
    analysisRows
      .filter((row) => row.conversationId && row.sessionId)
      .map((row) => pairKey(row.conversationId, row.sessionId))
  );
  const handoffSessions = new Set(
    analysisRows
      .filter((row) => row.handoffStatus === "Paso a asesor detectado" && row.conversationId && row.sessionId)
      .map((row) => pairKey(row.conversationId, row.sessionId))
  );
  const intentCounts = new Map<string, { utteranceCount: number; handoffSessions: Set<string> }>();
  for (const [index, row] of analysisRows.entries()) {
    const aggregate = intentCounts.get(row.intentName) ?? {
      utteranceCount: 0,
      handoffSessions: new Set<string>()
    };
    aggregate.utteranceCount += 1;
    if (
      row.handoffStatus === "Paso a asesor detectado" &&
      row.conversationId &&
      row.sessionId
    ) {
      aggregate.handoffSessions.add(pairKey(row.conversationId, row.sessionId));
    } else if (row.handoffStatus === "Paso a asesor detectado") {
      aggregate.handoffSessions.add(`row-${index}`);
    }
    intentCounts.set(row.intentName, aggregate);
  }

  return {
    rows: analysisRows,
    intentBreakdown: [...intentCounts.entries()]
      .map(([intentName, aggregate]) => ({
        intentName,
        utteranceCount: aggregate.utteranceCount,
        handoffSessionCount: aggregate.handoffSessions.size
      }))
      .sort((a, b) => b.utteranceCount - a.utteranceCount || a.intentName.localeCompare(b.intentName)),
    conversationCount: conversationIds.size,
    sessionCount: sessionIds.size,
    matchedIntentCount: analysisRows.filter(
      (row) =>
        row.intentStatus === "Intent y utterance coinciden exactamente" ||
        row.intentStatus === "Sugerido por coincidencia exacta; validar"
    ).length,
    handoffSessionCount: handoffSessions.size
  };
}
