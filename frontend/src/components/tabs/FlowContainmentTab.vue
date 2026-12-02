<script setup lang="ts">
import { computed, ref } from "vue";
import { Activity, AlertTriangle, Bot, CheckCircle2, XCircle } from "@lucide/vue";
import type { FlowContainmentSummary, FlowContainmentItem } from "../../types";
import { formatWait } from "../../utils/formatters";
import MetricCard from "../MetricCard.vue";

const props = defineProps<{
  containment: FlowContainmentSummary | null;
  loading: boolean;
  error: string;
}>();

const mediaFilter = ref<"all" | "voice" | "message" | "email">("all");
const statusFilter = ref<"all" | "Crítico" | "Advertencia" | "Operativo">("all");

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

      <!-- Formulas reference -->
      <article class="panel fc-formula-card">
        <div class="panel-heading">
          <div><span class="eyebrow">FÓRMULAS · NOC</span><h3>Cálculo de tasas</h3></div>
        </div>
        <div class="fc-formula-body">
          <div class="fc-formula">
            <strong>Tasa de Contención Neta (%)</strong>
            <code>= (Desconexiones con Outcome SUCCESS / Total entradas al bot) × 100</code>
          </div>
          <div class="fc-formula">
            <strong>Tasa de Escape por Fallo (%)</strong>
            <code>= (Salidas a cola por Error / Max Retries / Total salidas a cola) × 100</code>
          </div>
          <div class="fc-formula">
            <strong>Señal de alerta: Caída súbita</strong>
            <code>Contención 1h cae ≥ 15 pp respecto al promedio 24h → posible falla en Data Action interna o troncal.</code>
          </div>
          <div class="fc-formula">
            <strong>Señal de alerta: Bucle de reintentos</strong>
            <code>tFlow reciente ≥ 1.6× el promedio con contención &lt; 50% → usuarios atrapados en menú/validación.</code>
          </div>
        </div>
      </article>
    </template>
  </template>
</template>
