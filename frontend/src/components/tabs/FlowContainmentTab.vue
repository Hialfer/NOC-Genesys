<script setup lang="ts">
import { computed, ref, watch } from "vue";
import * as XLSX from "xlsx";
import { Activity, AlertTriangle, Bot, CheckCircle2, FileDown, GitBranch, Search, XCircle } from "@lucide/vue";
import {
  fetchFlowBlueprint,
  fetchOrganizationFlows,
  isAbortError,
  updateFlowUtterancesApi,
  type UtteranceUpdateItem,
  type UtteranceUpdateResult
} from "../../api";
import type {
  FlowBlueprintResult,
  FlowContainmentSummary,
  FlowContainmentItem,
  FlowListItem
} from "../../types";
import {
  analyzeConversationExport,
  type ConversationIntentAnalysis
} from "../../utils/conversation-intent-analysis";
import { formatWait } from "../../utils/formatters";
import MetricCard from "../MetricCard.vue";

const props = defineProps<{
  organizationId: string;
  containment: FlowContainmentSummary | null;
  loading: boolean;
  error: string;
}>();

const flowsList = ref<FlowListItem[]>([]);
const flowsLoading = ref(false);
const flowsError = ref("");
const selectedFlowId = ref("");
const utteranceFileUpdates = ref<UtteranceUpdateItem[]>([]);
const utteranceFileName = ref("");
const utteranceUpdating = ref(false);
const utteranceUpdateResult = ref<UtteranceUpdateResult | null>(null);

async function handleUtteranceFileUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  utteranceFileName.value = file.name;
  utteranceUpdateResult.value = null;

  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array" });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return;
  const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[firstSheet]!, { header: 1 });

  const parsed: UtteranceUpdateItem[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length < 2) continue;
    const intentName = String(row[0] ?? "").trim();
    const rawPhrases = String(row[1] ?? "").trim();
    if (!intentName || !rawPhrases) continue;
    const utterances = rawPhrases
      .split(/[•|\n]+/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    if (utterances.length > 0) {
      parsed.push({ intentName, utterances });
    }
  }
  utteranceFileUpdates.value = parsed;
  input.value = "";
}

async function applyUtteranceUpdates(): Promise<void> {
  if (!selectedFlowId.value || utteranceFileUpdates.value.length === 0) return;
  utteranceUpdating.value = true;
  utteranceUpdateResult.value = null;
  try {
    utteranceUpdateResult.value = await updateFlowUtterancesApi(
      props.organizationId,
      selectedFlowId.value,
      utteranceFileUpdates.value
    );
    if (utteranceUpdateResult.value.updated) {
      utteranceFileUpdates.value = [];
      await analyzeSelectedFlow();
    }
  } catch (err) {
    utteranceUpdateResult.value = {
      updated: false,
      matchedIntents: 0,
      addedUtterances: 0,
      message: err instanceof Error ? err.message : "Error al actualizar utterances"
    };
  } finally {
    utteranceUpdating.value = false;
  }
}

const blueprint = ref<FlowBlueprintResult | null>(null);
const blueprintLoading = ref(false);
const blueprintError = ref("");
const blueprintTab = ref<"intents" | "architecture">("intents");
const intentSearch = ref("");
const conversationAnalysis = ref<ConversationIntentAnalysis | null>(null);
const conversationAnalysisError = ref("");
const conversationAnalysisLoading = ref(false);

let flowsController: AbortController | null = null;
let blueprintController: AbortController | null = null;

async function loadFlows(orgId: string): Promise<void> {
  if (!orgId) return;
  flowsController?.abort();
  const controller = new AbortController();
  flowsController = controller;
  flowsLoading.value = true;
  flowsError.value = "";
  try {
    const res = await fetchOrganizationFlows(orgId, controller.signal);
    if (controller.signal.aborted) return;
    if (!res.available) {
      flowsList.value = [];
      flowsError.value = res.error ?? "No se pudieron listar los flujos.";
    } else {
      flowsList.value = res.flows;
      const firstBot = res.flows.find((f) => /bot/i.test(f.type)) ?? res.flows[0];
      if (firstBot) selectedFlowId.value = firstBot.id;
    }
  } catch (err) {
    if (isAbortError(err)) return;
    flowsError.value = err instanceof Error ? err.message : "Error consultando flujos.";
  } finally {
    if (flowsController === controller) flowsLoading.value = false;
  }
}

async function analyzeSelectedFlow(): Promise<void> {
  if (!props.organizationId || !selectedFlowId.value) return;
  blueprintController?.abort();
  const controller = new AbortController();
  blueprintController = controller;
  blueprintLoading.value = true;
  blueprintError.value = "";
  blueprint.value = null;
  conversationAnalysis.value = null;
  conversationAnalysisError.value = "";
  try {
    const res = await fetchFlowBlueprint(props.organizationId, selectedFlowId.value, controller.signal);
    if (controller.signal.aborted) return;
    blueprint.value = res;
    if (!res.available) {
      blueprintError.value = res.error ?? "No se pudo leer la configuración del flujo.";
    }
  } catch (err) {
    if (isAbortError(err)) return;
    blueprintError.value = err instanceof Error ? err.message : "Error analizando flujo.";
  } finally {
    if (blueprintController === controller) blueprintLoading.value = false;
  }
}

watch(
  () => props.organizationId,
  (orgId) => {
    flowsList.value = [];
    selectedFlowId.value = "";
    blueprint.value = null;
    blueprintError.value = "";
    conversationAnalysis.value = null;
    conversationAnalysisError.value = "";
    if (orgId) void loadFlows(orgId);
  },
  { immediate: true }
);

watch(selectedFlowId, () => {
  blueprintController?.abort();
  conversationAnalysis.value = null;
  conversationAnalysisError.value = "";
  if (blueprint.value?.flowId !== selectedFlowId.value) {
    blueprint.value = null;
  }
});

const filteredIntents = computed(() => {
  const intents = blueprint.value?.intents ?? [];
  const q = intentSearch.value.trim().toLocaleLowerCase();
  if (!q) return intents;
  return intents.filter(
    (intent) =>
      intent.name.toLocaleLowerCase().includes(q) ||
      intent.utterances.some((u) => u.toLocaleLowerCase().includes(q))
  );
});

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function triggerExcelDownload(
  filename: string,
  sheetName: string,
  rows: Array<Array<string | number | null | undefined>>,
  extraSheets: Array<{ name: string; rows: Array<Array<string | number | null | undefined>> }> = []
): void {
  const normalizedRows = rows.map((row) => row.map((cell) => (cell == null ? "" : cell)));
  const worksheet = XLSX.utils.aoa_to_sheet(normalizedRows);
  const colWidths = (normalizedRows[0] ?? []).map((_, colIdx) => {
    const maxLen = normalizedRows.reduce((max, row) => {
      const val = String(row[colIdx] ?? "");
      return Math.max(max, Math.min(60, val.length));
    }, 14);
    return { wch: maxLen + 4 };
  });
  worksheet["!cols"] = colWidths;
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  for (const extraSheet of extraSheets) {
    const extraWorksheet = XLSX.utils.aoa_to_sheet(
      extraSheet.rows.map((row) => row.map((cell) => (cell == null ? "" : cell)))
    );
    XLSX.utils.book_append_sheet(workbook, extraWorksheet, extraSheet.name);
  }
  XLSX.writeFile(workbook, filename);
}

function getConversationAnalysisRows(): Array<Array<string | number>> {
  const analysis = conversationAnalysis.value;
  if (!analysis) return [];
  return [
    [
      "Conversation ID",
      "Session ID",
      "Utterance",
      "Chat",
      "Intent analizado",
      "Intent Confidence",
      "Validación de intent",
      "Paso a asesor",
      "Evidencia"
    ],
    ...analysis.rows.map((row) => [
      row.conversationId,
      row.sessionId,
      row.utterance,
      row.chat,
      row.intentName,
      row.intentConfidence,
      row.intentStatus,
      row.handoffStatus,
      row.handoffEvidence
    ])
  ];
}

function getConversationSummaryRows(): Array<Array<string | number>> {
  const analysis = conversationAnalysis.value;
  if (!analysis) return [];
  return [
    ["Intent", "Utterances", "Sesiones con paso a asesor"],
    ...analysis.intentBreakdown.map((item) => [
      item.intentName,
      item.utteranceCount,
      item.handoffSessionCount
    ])
  ];
}

function getExecutiveSummaryRows(): Array<Array<string | number>> {
  const analysis = conversationAnalysis.value;
  if (!analysis) return [];
  const effective = analysis.effectiveHandoffSessionCount;
  const outOfHours = analysis.outOfHoursSessionCount;
  const resolved = analysis.botResolvedSessionCount;
  const effectivePercent = analysis.sessionCount
    ? `${((effective / analysis.sessionCount) * 100).toFixed(1)}%`
    : "No informado";
  const outOfHoursPercent = analysis.sessionCount
    ? `${((outOfHours / analysis.sessionCount) * 100).toFixed(1)}%`
    : "No informado";
  const resolvedPercent = analysis.sessionCount
    ? `${((resolved / analysis.sessionCount) * 100).toFixed(1)}%`
    : "No informado";
  return [
    ["Indicador", "Valor"],
    ["Registros analizados", analysis.totalTurnCount || analysis.rows.length],
    ["Conversaciones", analysis.conversationCount || "No informado"],
    ["Sesiones", analysis.sessionCount || "No informado"],
    ["Coincidencias exactas intent/utterance", analysis.matchedIntentCount],
    ["Sesiones con paso a asesor efectivo", effective],
    ["Porcentaje paso efectivo a asesor", effectivePercent],
    ["Sesiones con intento fuera de horario", outOfHours],
    ["Porcentaje fuera de horario", outOfHoursPercent],
    ["Sesiones resueltas por bot / autogestión", resolved],
    ["Porcentaje resuelto/no escalado", resolvedPercent]
  ];
}

function getHandoffRows(): Array<Array<string | number>> {
  const analysis = conversationAnalysis.value;
  if (!analysis) return [];
  return [
    ["Utterance", "Chat", "Intención", "Motivo o patrón observable", "Evidencia", "Conversation ID", "Session ID"],
    ...analysis.rows
      .filter((row) => row.handoffStatus === "Paso a asesor detectado")
      .map((row) => [
        row.utterance,
        row.chat || "No informado",
        row.intentName,
        row.intentStatus,
        row.handoffEvidence || "No informado",
        row.conversationId || "No informado",
        row.sessionId || "No informado"
      ])
  ];
}

function getFindingsRows(): Array<Array<string | number>> {
  const analysis = conversationAnalysis.value;
  if (!analysis) return [];
  const findings = analysis.rows.filter(
    (row) =>
      row.intentStatus !== "Intent y utterance coinciden exactamente" &&
      row.intentStatus !== "Sugerido por coincidencia exacta; validar"
  );
  return [
    ["Tipo de hallazgo", "Utterance", "Chat", "Intención", "Observación"],
    ...(findings.length
      ? findings.map((row) => [
          row.handoffStatus === "Paso a asesor detectado"
            ? "Escalada con discrepancia"
            : "Discrepancia o patrón por validar",
          row.utterance,
          row.chat || "No informado",
          row.intentName,
          row.intentStatus
        ])
      : [["Sin discrepancias relevantes", "", "", "", "No se detectaron hallazgos por validación"]])
  ];
}

async function loadConversationExport(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || !blueprint.value?.available) return;

  const activeFlowId = selectedFlowId.value;
  conversationAnalysisLoading.value = true;
  conversationAnalysisError.value = "";
  conversationAnalysis.value = null;
  try {
    const activeBlueprint = blueprint.value;
    if (!activeBlueprint?.available) {
      throw new Error("Analiza primero la configuración del flujo seleccionado.");
    }
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
    if (selectedFlowId.value !== activeFlowId || blueprint.value?.flowId !== activeFlowId) return;
    const firstSheetName =
      workbook.SheetNames.find((name) =>
        /detalle[_ ]turnos|detalle turnos|turnos/i.test(name)
      ) ??
      workbook.SheetNames.find((name) =>
        /sesiones[_ ]consolidadas|sesiones consolidadas/i.test(name)
      ) ??
      workbook.SheetNames[0];
    const sheet = firstSheetName ? workbook.Sheets[firstSheetName] : undefined;
    if (!sheet) throw new Error("El archivo no contiene una hoja con datos.");
    const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: "",
      raw: false
    });
    conversationAnalysis.value = analyzeConversationExport(records, activeBlueprint.intents);
  } catch (error) {
    conversationAnalysisError.value =
      error instanceof Error ? error.message : "No se pudo analizar el archivo.";
  } finally {
    conversationAnalysisLoading.value = false;
    input.value = "";
  }
}

function clearConversationAnalysis(): void {
  conversationAnalysis.value = null;
  conversationAnalysisError.value = "";
}

function downloadIntentsCsv(): void {
  const bp = blueprint.value;
  if (!bp || !bp.available) return;
  const rows: Array<Array<string | number | null | undefined>> = [
    ["Intencion", "Total_Frases", "Slots", "Utterance"]
  ];
  for (const intent of bp.intents) {
    const slots = intent.slots.join(" | ");
    if (intent.utterances.length === 0) {
      rows.push([intent.name, intent.utteranceCount, slots, ""]);
    } else {
      for (const u of intent.utterances) {
        rows.push([intent.name, intent.utteranceCount, slots, u]);
      }
    }
  }
  const safeName = bp.name.replace(/[^a-zA-Z0-9_-]+/g, "_");
  const analysisRows = getConversationAnalysisRows();
  const architectureRows: Array<Array<string | number | null | undefined>> = [
    ["Intención", "Tarea asociada", "Deriva a Task / Tarea"],
    ...(bp.intentTaskMap ?? []).map((item) => [
      item.intentName,
      item.taskName,
      item.derivedTasks.length
        ? item.derivedTasks.join(" | ")
        : "Sin derivación (Fin de tarea / Respuesta directa)"
    ])
  ];
  const executiveRows = getExecutiveSummaryRows();
  const handoffRows = getHandoffRows();
  const findingsRows = getFindingsRows();
  triggerExcelDownload(
    `${safeName}_Reporte_1.xlsx`,
    "Reporte 1 - Resumen",
    executiveRows,
    [
      { name: "Reporte 1 - Intenciones", rows },
      { name: "Reporte 1 - Frases", rows: analysisRows.length ? analysisRows : [["No informado"]] },
      { name: "Reporte 1 - Escaladas", rows: handoffRows },
      { name: "Reporte 1 - Hallazgos", rows: findingsRows },
      { name: "Reporte 1 - Arquitectura", rows: architectureRows }
    ]
  );
}

const mediaFilter = ref<"all" | "voice" | "message" | "email">("all");
const statusFilter = ref<"all" | "Crítico" | "Advertencia" | "Operativo">("all");

function isAgentHandoff(item: { actionType: string; actionName: string; target: string }): boolean {
  const hay = `${item.actionType} ${item.actionName} ${item.target}`.toLocaleLowerCase();
  return /transfertoacd|transfertouser|agente|asesor|escalat|cola|queue/i.test(hay);
}

const SLA_RING_C = 2 * Math.PI * 20; // r=20 -> ~125.66

function slaRing(pct: number | null): string {
  if (pct === null) return `0 ${SLA_RING_C}`;
  const filled = (Math.min(100, Math.max(0, pct)) / 100) * SLA_RING_C;
  return `${filled} ${SLA_RING_C - filled}`;
}

function containmentColor(pct: number | null): string {
  if (pct === null) return "#94a3b8";
  if (pct >= 70) return "#16a34a";
  if (pct >= 40) return "#d97706";
  return "#dc2626";
}

function failEscapeColor(pct: number | null): string {
  if (pct === null) return "#94a3b8";
  if (pct <= 15) return "#16a34a";
  if (pct <= 35) return "#d97706";
  return "#dc2626";
}

function statusChipClass(status: FlowContainmentItem["status"]): string {
  if (status === "Crítico") return "fc-chip-crit";
  if (status === "Advertencia") return "fc-chip-warn";
  if (status === "Operativo") return "fc-chip-ok";
  return "fc-chip-nodata";
}

function mediaIcon(media: string): string {
  if (media === "voice") return "☎";
  if (media === "message") return "💬";
  if (media === "email") return "✉";
  return "⚙";
}

function flowTypeLabel(type: string): string {
  const map: Record<string, string> = {
    inboundcall: "Llamada entrante",
    outboundcall: "Llamada saliente",
    digitalbot: "Bot digital",
    inboundshortmessage: "SMS / Chat",
    inboundemail: "Email",
    inqueuecall: "In-Queue",
    workflow: "Workflow",
    securecall: "Secure Call"
  };
  return map[type.toLowerCase()] ?? type;
}

function alertSeverityClass(sev: string): string {
  if (sev === "Crítica") return "fc-alert-crit";
  if (sev === "Advertencia") return "fc-alert-warn";
  return "fc-alert-info";
}

const globalContainmentPercent = computed(() => {
  if (!props.containment) return null;
  return props.containment.netContainmentPercent;
});

const visibleFlows = computed(() => {
  const flows = props.containment?.flows ?? [];
  return flows.filter((f) => {
    if (mediaFilter.value !== "all" && f.mediaType !== mediaFilter.value) return false;
    if (statusFilter.value !== "all" && f.status !== statusFilter.value) return false;
    return true;
  });
});

const criticalFlowCount = computed(
  () => (props.containment?.flows ?? []).filter((f) => f.status === "Crítico").length
);
const warningFlowCount = computed(
  () => (props.containment?.flows ?? []).filter((f) => f.status === "Advertencia").length
);
</script>

<template>
  <div class="section-title">
    <div>
      <span class="eyebrow">IVR · BOTS · ARCHITECT</span>
      <h2>Contención vs. Escape en Flujos</h2>
    </div>
    <span class="sample-note"><span class="live-pulse"></span> Datos reales de Genesys Cloud · últimas 24h</span>
  </div>

  <div v-if="loading && !containment" class="table-message">Consultando Flow Outcomes y métricas de Architect…</div>
  <div v-else-if="error && !containment" class="table-message table-error">{{ error }}</div>

  <template v-else-if="containment">
    <div v-if="!containment.available" class="table-message table-error">
      {{ containment.error ?? "No se pudieron consultar las métricas de flujos en Genesys Cloud." }}
    </div>

    <template v-else>
      <!-- Metric strip -->
      <div class="metrics-grid">
        <MetricCard
          label="Tasa de contención neta"
          :value="globalContainmentPercent === null ? 'Sin datos' : `${globalContainmentPercent}%`"
          :detail="
            containment.mode === 'mixed'
              ? 'Combinado: Flow Outcomes y aproximación'
              : containment.hasConfiguredOutcomes
                ? 'Basado en Flow Outcomes (SUCCESS)'
                : 'Aproximado: Disconnect vs Exit'
          "
          :icon="CheckCircle2"
          :tone="globalContainmentPercent !== null && globalContainmentPercent >= 70 ? 'green' : globalContainmentPercent !== null && globalContainmentPercent >= 40 ? 'amber' : 'red'"
        />
        <MetricCard
          label="Escape por fallo"
          :value="containment.failureEscapePercent === null ? 'Sin datos' : `${containment.failureEscapePercent}%`"
          :detail="`${containment.failureEscape} salidas a cola por error / reintentos`"
          :icon="XCircle"
          :tone="containment.failureEscapePercent !== null && containment.failureEscapePercent <= 15 ? 'green' : containment.failureEscapePercent !== null && containment.failureEscapePercent <= 35 ? 'amber' : 'red'"
        />
        <MetricCard
          label="Entradas al bot (24h)"
          :value="containment.totalEntries.toLocaleString('es-ES')"
          :detail="`Escape controlado: ${containment.controlledEscape.toLocaleString('es-ES')}`"
          :icon="Bot"
        />
        <MetricCard
          label="Duración promedio en flujo"
          :value="formatWait(containment.avgFlowSeconds)"
          :detail="`Flujos: ${containment.flows.length} · Con alertas: ${criticalFlowCount + warningFlowCount}`"
          :icon="Activity"
        />
      </div>

      <!-- Mode notice -->
      <div v-if="containment.mode !== 'flow_outcomes'" class="fc-mode-notice">
        <AlertTriangle :size="14" />
        <template v-if="containment.mode === 'mixed'">
          El resultado global combina flujos con <strong>Flow Outcomes</strong> y flujos con la
          aproximación <code>tFlowDisconnect</code> vs <code>tFlowExit</code>. Revisa el modo de
          cada flujo para interpretar la tasa.
        </template>
        <template v-else>
          Los flujos no tienen <strong>Flow Outcomes</strong> configurados en Architect. Se muestra
          una aproximación usando <code>tFlowDisconnect</code> (auto-servido) vs
          <code>tFlowExit</code> (salida a cola). Para métricas exactas, agrega
          <em>Initialize / Set Flow Outcome</em> en cada flujo de IVR/bot.
        </template>
      </div>

      <!-- Alerts banner -->
      <article v-if="containment.alerts.length" class="panel fc-alerts-panel">
        <div class="panel-heading">
          <div>
            <span class="eyebrow">ALERTAS · BOTS / IVR</span>
            <h3>Señales de fallo detectadas ({{ containment.alerts.filter(a => a.pattern !== 'NO_OUTCOMES').length }})</h3>
          </div>
          <AlertTriangle :size="18" />
        </div>
        <div
          v-for="(alert, idx) in containment.alerts.filter(a => a.pattern !== 'NO_OUTCOMES')"
          :key="idx"
          class="fc-alert-row"
          :class="alertSeverityClass(alert.severity)"
        >
          <span class="fc-alert-sev">{{ alert.severity }}</span>
          <div class="fc-alert-body">
            <strong>{{ alert.flowName }}</strong>
            <span>{{ alert.message }}</span>
          </div>
        </div>
      </article>

      <!-- Taxonomia ref card -->
      <article class="panel fc-taxonomy-card">
        <div class="panel-heading">
          <div><span class="eyebrow">REFERENCIA · NOC</span><h3>Taxonomía de salida de flujos</h3></div>
        </div>
        <div class="fc-taxonomy-grid">
          <div class="fc-taxon fc-taxon-ok">
            <strong>Contención Efectiva</strong>
            <span>tFlowDisconnect + FlowOutcome = SUCCESS. El bot resolvió el caso de punta a punta.</span>
            <code>{{ containment.effectiveContainment.toLocaleString() }}</code>
          </div>
          <div class="fc-taxon fc-taxon-warn">
            <strong>Abandono en Bot</strong>
            <span>tFlowDisconnect sin FlowOutcome SUCCESS. El usuario colgó o cerró el chat a mitad del flujo.</span>
            <code>{{ containment.botAbandonment.toLocaleString() }}</code>
          </div>
          <div class="fc-taxon fc-taxon-blue">
            <strong>Escape Controlado</strong>
            <span>tFlowExit hacia cola por motivo de negocio (usuario eligió "Ventas", etc.).</span>
            <code>{{ containment.controlledEscape.toLocaleString() }}</code>
          </div>
          <div class="fc-taxon fc-taxon-crit">
            <strong>Escape por Fallo</strong>
            <span>tFlowExit disparado por Event Error, Data Action Failure o Max Retries. <em>Alerta crítica NOC.</em></span>
            <code>{{ containment.failureEscape.toLocaleString() }}</code>
          </div>
        </div>
      </article>

      <!-- Flow table -->
      <article class="panel">
        <div class="panel-heading">
          <div>
            <span class="eyebrow">DETALLE · FLUJOS ARCHITECT</span>
            <h3>Por flujo ({{ visibleFlows.length }})</h3>
          </div>
          <div class="fc-filters">
            <select v-model="mediaFilter" class="fc-select" aria-label="Filtrar por medio">
              <option value="all">Todos los medios</option>
              <option value="voice">☎ Voz</option>
              <option value="message">💬 Mensajería</option>
              <option value="email">✉ Email</option>
            </select>
            <select v-model="statusFilter" class="fc-select" aria-label="Filtrar por estado">
              <option value="all">Todos los estados</option>
              <option value="Crítico">Crítico</option>
              <option value="Advertencia">Advertencia</option>
              <option value="Operativo">Operativo</option>
            </select>
          </div>
        </div>

        <div v-if="!visibleFlows.length" class="table-message">
          No hay flujos con datos en los filtros seleccionados.
        </div>

        <div v-else class="fc-flow-table">
          <div class="fc-flow-head">
            <span>Flujo</span>
            <span>Tipo / Medio</span>
            <span>Contención</span>
            <span>Escape fallo</span>
            <span>Entradas</span>
            <span>Duración prom.</span>
            <span>Estado</span>
          </div>
          <div v-for="flow in visibleFlows" :key="`${flow.flowId}::${flow.mediaType}`" class="fc-flow-row">
            <!-- Flow name + mode -->
            <div class="fc-flow-name-cell">
              <strong :title="flow.flowId">{{ flow.flowName }}</strong>
              <span class="fc-mode-tag" :title="flow.mode === 'flow_outcomes' ? 'Flow Outcomes configurados' : 'Aproximación Disconnect/Exit'">
                {{ flow.mode === "flow_outcomes" ? "Outcomes" : "Aprox." }}
              </span>
            </div>
            <!-- Type / Media -->
            <div class="fc-flow-meta">
              <span>{{ mediaIcon(flow.mediaType) }} {{ flowTypeLabel(flow.flowType) }}</span>
            </div>
            <!-- Containment ring -->
            <div class="fc-ring-cell">
              <svg viewBox="0 0 48 48" class="fc-ring-svg" :aria-label="`Contención ${flow.netContainmentPercent ?? 0}%`">
                <circle cx="24" cy="24" r="20" fill="none" stroke="#e2e8f0" stroke-width="5" />
                <circle
                  cx="24" cy="24" r="20" fill="none"
                  :stroke="containmentColor(flow.netContainmentPercent)"
                  stroke-width="5" stroke-linecap="round"
                  :stroke-dasharray="slaRing(flow.netContainmentPercent)"
                  transform="rotate(-90 24 24)"
                />
                <text x="24" y="27" text-anchor="middle" class="fc-ring-text">
                  {{ flow.netContainmentPercent === null ? "—" : `${flow.netContainmentPercent.toFixed(0)}%` }}
                </text>
              </svg>
              <span v-if="flow.recentContainmentPercent !== null" class="fc-recent-tag" :title="'Última hora'">
                1h: {{ flow.recentContainmentPercent }}%
              </span>
            </div>
            <!-- Failure escape -->
            <div class="fc-ring-cell">
              <svg viewBox="0 0 48 48" class="fc-ring-svg" :aria-label="`Escape fallo ${flow.failureEscapePercent ?? 0}%`">
                <circle cx="24" cy="24" r="20" fill="none" stroke="#e2e8f0" stroke-width="5" />
                <circle
                  cx="24" cy="24" r="20" fill="none"
                  :stroke="failEscapeColor(flow.failureEscapePercent)"
                  stroke-width="5" stroke-linecap="round"
                  :stroke-dasharray="slaRing(flow.failureEscapePercent)"
                  transform="rotate(-90 24 24)"
                />
                <text x="24" y="27" text-anchor="middle" class="fc-ring-text">
                  {{ flow.failureEscapePercent === null ? "—" : `${flow.failureEscapePercent.toFixed(0)}%` }}
                </text>
              </svg>
              <span class="fc-recent-tag" :title="'Salidas a cola por fallo'">{{ flow.failureEscape }}</span>
            </div>
            <!-- Volume -->
            <div class="fc-flow-vol">
              <strong>{{ flow.totalEntries.toLocaleString() }}</strong>
              <div class="fc-vol-breakdown">
                <span
                  class="fc-vol-pill fc-vol-ok"
                  :class="{ 'is-zero': flow.effectiveContainment === 0 }"
                  title="Contención efectiva"
                >↓ {{ flow.effectiveContainment.toLocaleString() }}</span>
                <span
                  class="fc-vol-pill fc-vol-warn"
                  :class="{ 'is-zero': flow.botAbandonment === 0 }"
                  title="Abandono en Bot"
                >✕ {{ flow.botAbandonment.toLocaleString() }}</span>
                <span
                  class="fc-vol-pill fc-vol-blue"
                  :class="{ 'is-zero': flow.controlledEscape === 0 }"
                  title="Escape controlado (negocio)"
                >→ {{ flow.controlledEscape.toLocaleString() }}</span>
                <span
                  class="fc-vol-pill fc-vol-crit"
                  :class="{ 'is-zero': flow.failureEscape === 0 }"
                  title="Escape por fallo / fricción"
                >⚠ {{ flow.failureEscape.toLocaleString() }}</span>
              </div>
            </div>
            <!-- Avg duration -->
            <div class="fc-flow-dur">
              <span>{{ formatWait(flow.avgFlowSeconds) }}</span>
              <span v-if="flow.recentAvgFlowSeconds > 0 && flow.recentAvgFlowSeconds !== flow.avgFlowSeconds" class="fc-recent-tag">1h: {{ formatWait(flow.recentAvgFlowSeconds) }}</span>
            </div>
            <!-- Status badge -->
            <span class="cipher-chip" :class="statusChipClass(flow.status)">{{ flow.status }}</span>
          </div>
        </div>

        <!-- Legend -->
        <div class="fc-legend" aria-label="Leyenda de estados de salida">
          <span class="fc-legend-item fc-vol-ok"><i class="fc-legend-dot"></i>↓ Contención</span>
          <span class="fc-legend-item fc-vol-warn"><i class="fc-legend-dot"></i>✕ Abandono</span>
          <span class="fc-legend-item fc-vol-blue"><i class="fc-legend-dot"></i>→ Escape controlado</span>
          <span class="fc-legend-item fc-vol-crit"><i class="fc-legend-dot"></i>⚠ Escape por fallo</span>
        </div>
      </article>

    </template>
  </template>

  <!-- Architect Flow Inspector: Intents, Utterances, Architecture & PDF Export -->
  <section class="panel fc-inspector-panel">
    <div class="panel-heading">
      <div>
        <span class="eyebrow">ARCHITECT · INTENCIONES, UTTERANCES Y ARQUITECTURA</span>
        <h3>Documentación e Intenciones de Flujos</h3>
      </div>
      <GitBranch :size="18" />
    </div>

    <div class="fc-inspector-controls">
      <select v-model="selectedFlowId" class="fc-flow-select" :disabled="flowsLoading || !flowsList.length" aria-label="Seleccionar flujo">
        <option value="" disabled>{{ flowsLoading ? "Cargando flujos..." : "Selecciona un flujo" }}</option>
        <option v-for="f in flowsList" :key="f.id" :value="f.id">
          {{ f.name }} ({{ f.type }})
        </option>
      </select>
      <button type="button" class="primary-button" :disabled="!selectedFlowId || blueprintLoading" @click="analyzeSelectedFlow">
        {{ blueprintLoading ? "Analizando..." : "Analizar flujo" }}
      </button>
      <label v-if="blueprint && blueprint.available" class="tel-refresh-btn fc-upload-button">
        Cargar Utterances (Excel / CSV)
        <input
          type="file"
          accept=".csv,.xlsx,.xls"
          :disabled="utteranceUpdating"
          @change="handleUtteranceFileUpload"
        />
      </label>
    </div>

    <div v-if="utteranceFileUpdates.length > 0" class="fc-utterance-bar">
      <span>
        Archivo <strong>{{ utteranceFileName }}</strong>: {{ utteranceFileUpdates.length }} intenciones listas para actualizar.
      </span>
      <div class="fc-utterance-actions">
        <button
          type="button"
          class="tel-refresh-btn"
          :disabled="utteranceUpdating"
          @click="utteranceFileUpdates = []; utteranceFileName = ''; utteranceUpdateResult = null"
        >
          Cancelar
        </button>
        <button type="button" class="primary-button" :disabled="utteranceUpdating" @click="applyUtteranceUpdates">
          {{ utteranceUpdating ? "Actualizando en Genesys..." : "Actualizar Utterances en Genesys" }}
        </button>
      </div>
    </div>

    <div
      v-if="utteranceUpdateResult"
      class="fc-utterance-bar"
      :class="utteranceUpdateResult.updated ? 'ok' : 'warn'"
    >
      <span>{{ utteranceUpdateResult.permissionError || utteranceUpdateResult.message }}</span>
    </div>

    <div v-if="flowsError" class="table-message table-error">{{ flowsError }}</div>
    <div v-else-if="blueprintError" class="table-message table-error">{{ blueprintError }}</div>

    <template v-if="blueprint && blueprint.available">
      <div class="fc-bp-kpis">
        <div><span>Intenciones</span><strong>{{ blueprint.intents.length }}</strong></div>
        <div><span>Frases / Utterances</span><strong>{{ blueprint.totalUtterances }}</strong></div>
        <div><span>Web Services / Data Actions</span><strong>{{ blueprint.dataActions.length }}</strong></div>
        <div><span>Reglas de negocio</span><strong>{{ blueprint.businessRules.length }}</strong></div>
        <div><span>Rutas de salida</span><strong>{{ blueprint.exitRoutes.length }}</strong></div>
        <div><span>Secuencias / Tareas</span><strong>{{ blueprint.sequences.length }}</strong></div>
      </div>

      <section class="fc-conversation-analysis" aria-labelledby="fc-conversation-analysis-title">
        <div class="fc-analysis-heading">
          <div>
            <h4 id="fc-conversation-analysis-title">Análisis de utterances por conversación</h4>
            <p>
              Carga el reporte consolidado CSV o Excel. El lector usa automáticamente
              <strong>Detalle_Turnos</strong> o <strong>Sesiones_Consolidadas</strong>.
            </p>
          </div>
          <button
            v-if="conversationAnalysis"
            type="button"
            class="tel-window-btn"
            @click="clearConversationAnalysis"
          >
            Limpiar análisis
          </button>
        </div>
        <div v-if="conversationAnalysisError" class="table-message table-error">
          {{ conversationAnalysisError }}
        </div>
        <template v-if="conversationAnalysis">
          <div class="fc-analysis-kpis">
            <div><span>Turnos analizados</span><strong>{{ conversationAnalysis.totalTurnCount }}</strong></div>
            <div><span>Conversaciones</span><strong>{{ conversationAnalysis.conversationCount }}</strong></div>
            <div><span>Sesiones</span><strong>{{ conversationAnalysis.sessionCount }}</strong></div>
            <div><span>Paso efectivo a asesor</span><strong>{{ conversationAnalysis.effectiveHandoffSessionCount }}</strong></div>
            <div><span>Intentos fuera de horario</span><strong>{{ conversationAnalysis.outOfHoursSessionCount }}</strong></div>
            <div><span>Resueltas por bot</span><strong>{{ conversationAnalysis.botResolvedSessionCount }}</strong></div>
          </div>
          <p class="fc-analysis-note">
            El intent del export se valida contra el catálogo del flujo. Si no viene informado,
            solo se sugiere un intent ante una coincidencia exacta de utterance; las transferencias
            se marcan por señales en Ask Action, Flow Invocation, Tool Call o Data Action.
          </p>
          <div class="fc-analysis-table-wrap">
            <table class="fc-analysis-table">
              <thead>
                <tr>
                  <th>Conversation ID</th>
                  <th>Session ID</th>
                  <th>Utterance</th>
                  <th>Intent</th>
                  <th>Validación</th>
                  <th>Confianza</th>
                  <th>Paso a asesor</th>
                  <th>Evidencia</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, index) in conversationAnalysis.rows" :key="`${row.conversationId}-${row.sessionId}-${index}`">
                  <td>{{ row.conversationId || "—" }}</td>
                  <td>{{ row.sessionId || "—" }}</td>
                  <td>{{ row.utterance }}</td>
                  <td>{{ row.intentName }}</td>
                  <td>{{ row.intentStatus }}</td>
                  <td>{{ row.intentConfidence || "—" }}</td>
                  <td>{{ row.handoffStatus }}</td>
                  <td>{{ row.handoffEvidence || "—" }}</td>
                </tr>
                <tr v-if="!conversationAnalysis.rows.length">
                  <td colspan="8">El archivo no contiene filas con una utterance.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </section>

      <div class="fc-bp-tabs">
        <button type="button" class="tel-window-btn" :class="{ active: blueprintTab === 'intents' }" @click="blueprintTab = 'intents'">
          Intenciones y Palabras Clave ({{ blueprint.intents.length }})
        </button>
        <button type="button" class="tel-window-btn" :class="{ active: blueprintTab === 'architecture' }" @click="blueprintTab = 'architecture'">
          Arquitectura, Web Services y Reglas
        </button>
        <div v-if="blueprintTab === 'intents'" class="fc-intent-search">
          <Search :size="14" />
          <input v-model="intentSearch" type="search" placeholder="Verificar frase o palabra clave..." />
        </div>
      </div>

      <div v-if="blueprintTab === 'intents'">
        <div v-if="!filteredIntents.length" class="table-message">
          {{ blueprint.intents.length ? "Ninguna intención coincide con la frase buscada." : "Este flujo no tiene intenciones NLU configuradas." }}
        </div>
        <div v-else class="fc-intents-list">
          <div v-for="intent in filteredIntents" :key="intent.id" class="fc-intent-card">
            <div class="fc-intent-head">
              <strong>{{ intent.name }}</strong>
              <span class="tel-mini-chip">{{ intent.utteranceCount }} frases</span>
            </div>
            <div v-if="intent.slots.length" class="fc-intent-slots">
              Slots: {{ intent.slots.join(", ") }}
            </div>
            <div class="fc-utterance-chips">
              <span
                v-for="(u, idx) in intent.utterances"
                :key="`${intent.id}-${idx}`"
                class="tel-dnis-chip"
                :class="{ 'dnis-live': intentSearch.trim() && u.toLocaleLowerCase().includes(intentSearch.trim().toLocaleLowerCase()) }"
              >
                {{ u }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div v-else class="fc-arch-sections">
        <div v-if="blueprint.dataActions.length">
          <h4>Web Services / Data Actions ({{ blueprint.dataActions.length }})</h4>
          <div class="fc-arch-list">
            <div v-for="(da, idx) in blueprint.dataActions" :key="`da-${idx}`" class="fc-arch-item">
              <strong>{{ da.dataActionName ?? da.actionName }}</strong>
              <span>Secuencia: {{ da.sequenceName }}{{ da.category ? ` · ${da.category}` : "" }}</span>
            </div>
          </div>
        </div>
        <div v-if="blueprint.businessRules.length">
          <h4>Reglas de negocio y bifurcaciones ({{ blueprint.businessRules.length }})</h4>
          <div class="fc-arch-list">
            <div v-for="(rule, idx) in blueprint.businessRules" :key="`rule-${idx}`" class="fc-arch-item">
              <strong>{{ rule.actionName }} ({{ rule.actionType }})</strong>
              <span>Secuencia: {{ rule.sequenceName }}{{ rule.condition ? ` · Condición: ${rule.condition}` : "" }}{{ rule.branches.length ? ` · Ramas: ${rule.branches.join(" / ")}` : "" }}</span>
            </div>
          </div>
        </div>
        <div v-if="blueprint.exitRoutes.length">
          <h4>Rutas de salida y transferencias ({{ blueprint.exitRoutes.length }})</h4>
          <div class="fc-arch-list">
            <div
              v-for="(ex, idx) in blueprint.exitRoutes"
              :key="`ex-${idx}`"
              class="fc-arch-item"
              :class="{ 'is-agent-handoff': isAgentHandoff(ex) }"
            >
              <div class="fc-exit-head">
                <strong>{{ ex.target }}</strong>
                <span v-if="isAgentHandoff(ex)" class="fc-agent-badge">Paso a Agente / Asesor</span>
              </div>
              <span>{{ ex.sequenceName }} · {{ ex.actionType }} ({{ ex.actionName }})</span>
            </div>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>
