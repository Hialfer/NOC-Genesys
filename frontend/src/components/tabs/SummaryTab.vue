<script setup lang="ts">
import { computed, ref } from "vue";
import {
  Activity,
  AlertTriangle,
  AudioLines,
  ClipboardList,
  Clock3,
  Headphones,
  Network,
  PhoneCall,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Users
} from "@lucide/vue";
import type { MonitoringSnapshot, ServiceStatus } from "../../types";
import { formatWait } from "../../utils/formatters";
import StatusBadge from "../StatusBadge.vue";

const props = defineProps<{
  snapshot: MonitoringSnapshot;
  activeAlertsCount: number;
}>();

const emit = defineEmits<{
  navigate: [tab: string];
}>();

const queueFilterMode = ref<"active" | "critical">("active");

const displayedQueues = computed(() => {
  if (queueFilterMode.value === "critical") {
    return props.snapshot.criticalQueues.filter(
      (queue) => queue.waiting > 0 || queue.interactingAgents > 0
    );
  }
  return props.snapshot.criticalQueues;
});

const agentsTotal = computed(() => {
  const agents = props.snapshot.summary.agents;
  return agents.available + agents.onCall + agents.onBreak + agents.acw;
});

const waitingShare = computed(() => {
  const { waitingInteractions, interactingCalls } = props.snapshot.summary;
  const total = waitingInteractions + interactingCalls;
  return total > 0 ? (waitingInteractions / total) * 100 : 0;
});

const activeCallsTotal = computed(() => {
  const { inboundRealTimeCalls, outboundRealTimeCalls } = props.snapshot.summary;
  return inboundRealTimeCalls === null || outboundRealTimeCalls === null
    ? null
    : Math.max(0, inboundRealTimeCalls) + Math.max(0, outboundRealTimeCalls);
});

const inboundShare = computed(() => {
  const total = activeCallsTotal.value ?? 0;
  const inbound = Math.max(0, props.snapshot.summary.inboundRealTimeCalls ?? 0);
  return total > 0 ? (inbound / total) * 100 : 0;
});

const outboundShare = computed(() => (activeCallsTotal.value ? 100 - inboundShare.value : 0));

const agentAvailableShare = computed(() =>
  agentsTotal.value > 0 ? (props.snapshot.summary.agents.available / agentsTotal.value) * 100 : 0
);

const queueWaitBars = computed(() => {
  const queues = [...props.snapshot.criticalQueues]
    .filter((queue) => queue.longestWaitingSeconds > 0)
    .sort((left, right) => right.longestWaitingSeconds - left.longestWaitingSeconds)
    .slice(0, 3);
  const maxWait = queues[0]?.longestWaitingSeconds ?? 0;
  return queues.map((queue) => ({
    queueId: queue.queueId,
    name: queue.name,
    seconds: queue.longestWaitingSeconds,
    width: maxWait > 0 ? (queue.longestWaitingSeconds / maxWait) * 100 : 0
  }));
});

const trafficBreakdown = computed(() => {
  const { offeredCalls, answeredCalls, abandonedCalls } = props.snapshot.summary;
  const offered = Math.max(0, offeredCalls ?? 0);
  const answered = Math.max(0, answeredCalls ?? 0);
  const abandoned = Math.max(0, abandonedCalls ?? 0);
  const total = Math.max(offered, answered + abandoned);
  const other = Math.max(0, offered - answered - abandoned);
  return {
    answered,
    abandoned,
    other,
    answeredWidth: total > 0 ? (answered / total) * 100 : 0,
    abandonedWidth: total > 0 ? (abandoned / total) * 100 : 0,
    otherWidth: total > 0 ? (other / total) * 100 : 0
  };
});

const maxAnswerHandleSeconds = computed(() =>
  Math.max(
    props.snapshot.summary.averageAnswerSeconds ?? 0,
    props.snapshot.summary.averageHandleSeconds ?? 0
  )
);

function ringStyle(percent: number, color: string): Record<string, string> {
  const value = Math.min(100, Math.max(0, percent));
  return {
    background: `conic-gradient(${color} 0 ${value}%, #e8eef5 ${value}% 100%)`
  };
}

function durationBarWidth(seconds: number | null): string {
  const max = maxAnswerHandleSeconds.value;
  return `${seconds !== null && max > 0 ? (seconds / max) * 100 : 0}%`;
}

const slaTone = computed<"green" | "amber" | "red">(() => {
  const sla = props.snapshot.summary.slaPercent;
  if (sla === null) return "green";
  if (sla >= 80) return "green";
  if (sla >= 60) return "amber";
  return "red";
});

const externalTrunks = computed(() =>
  props.snapshot.telephony.sipTrunks.filter((t) => t.trunkType === "EXTERNAL")
);
const operativeTrunks = computed(() =>
  externalTrunks.value.filter((t) => t.status === "Operativo").length
);
const operativeEdges = computed(() =>
  props.snapshot.telephony.edges.filter((e) => e.status === "Operativo").length
);
const telephonyStatus = computed<ServiceStatus>(() => {
  if (!props.snapshot.availability.trunks && !props.snapshot.availability.edges) {
    return props.snapshot.telephony.dataSource === "Sin permisos" ? "Degradado" : "Sin datos";
  }
  if (
    externalTrunks.value.some((t) => t.status === "Crítico") ||
    props.snapshot.telephony.edges.some((e) => e.status === "Crítico")
  ) {
    return "Crítico";
  }
  if (
    externalTrunks.value.some((t) => t.status === "Degradado") ||
    props.snapshot.telephony.edges.some((e) => e.status === "Degradado") ||
    (props.snapshot.telephony.mosAverage !== null && props.snapshot.telephony.mosAverage < 4.0)
  ) {
    return "Degradado";
  }
  return "Operativo";
});

const certAlerts = computed(() =>
  props.snapshot.alerts.filter((a) => a.component === "Certificados")
);
const certStatus = computed<ServiceStatus>(() => {
  if (certAlerts.value.some((a) => a.severity === "Crítica")) return "Crítico";
  if (certAlerts.value.some((a) => a.severity === "Advertencia")) return "Degradado";
  return "Operativo";
});

const criticalAuditCount = computed(() =>
  props.snapshot.recentChanges.filter((c) => c.securityFlag === "Crítica").length
);
const warnAuditCount = computed(() =>
  props.snapshot.recentChanges.filter((c) => c.securityFlag === "Advertencia").length
);
const auditStatus = computed<ServiceStatus>(() => {
  if (!props.snapshot.availability.recentChanges) return "Sin datos";
  if (criticalAuditCount.value > 0) return "Crítico";
  if (warnAuditCount.value > 0) return "Degradado";
  return "Operativo";
});

const criticalAlertsCount = computed(() =>
  props.snapshot.alerts.filter((a) => a.severity === "Crítica").length
);
const alertsStatus = computed<ServiceStatus>(() => {
  if (criticalAlertsCount.value > 0) return "Crítico";
  if (props.activeAlertsCount > 0) return "Degradado";
  return "Operativo";
});
</script>

<template>
  <div class="section-title">
    <div><span class="eyebrow">CONTACT CENTER</span><h2>Resumen operativo</h2></div>
    <span class="sample-note"><span class="live-pulse"></span> Datos reales de Genesys Cloud</span>
  </div>
  <div class="metrics-grid summary-metrics-grid">
    <article class="metric-card summary-kpi">
      <div class="metric-heading"><span>Llamadas en espera</span><Headphones :size="17" /></div>
      <div class="summary-kpi-main">
        <div class="metric-value">{{ snapshot.availability.queueObservations ? snapshot.summary.waitingInteractions : (snapshot.availability.queueObservationsForbidden ? "Sin permisos" : "Sin datos") }}</div>
        <div
          v-if="snapshot.availability.queueObservations"
          class="summary-ring"
          :style="ringStyle(waitingShare, 'var(--amber)')"
          role="img"
          :aria-label="`${waitingShare.toFixed(1)}% de las llamadas activas están en espera`"
        ></div>
      </div>
      <div class="metric-detail">{{ snapshot.availability.queueObservations ? `${snapshot.summary.interactingCalls} interactuando · ${waitingShare.toFixed(1)}% en espera` : "Estado de cola" }}</div>
    </article>
    <article class="metric-card summary-kpi tone-amber">
      <div class="metric-heading"><span>Espera máxima actual</span><Clock3 :size="17" /></div>
      <div class="metric-value">{{ snapshot.availability.queueObservations ? formatWait(snapshot.summary.maxWaitSeconds) : (snapshot.availability.queueObservationsForbidden ? "Sin permisos" : "Sin datos") }}</div>
      <div v-if="snapshot.availability.queueObservations && queueWaitBars.length" class="summary-queue-bars">
        <div v-for="queue in queueWaitBars" :key="queue.queueId" class="summary-queue-bar" :title="`${queue.name}: ${formatWait(queue.seconds)}`">
          <span>{{ queue.name }}</span>
          <div class="summary-bar-track"><i :style="{ width: `${queue.width}%` }"></i></div>
          <small>{{ formatWait(queue.seconds) }}</small>
        </div>
      </div>
      <div v-else class="metric-detail">{{ snapshot.availability.queueObservations ? "Sin llamadas en espera" : "Mayor tiempo en cola" }}</div>
    </article>
    <article class="metric-card summary-kpi tone-green">
      <div class="metric-heading"><span>Entrantes en curso</span><Headphones :size="17" /></div>
      <div class="summary-kpi-main">
        <div class="metric-value">{{ snapshot.summary.inboundRealTimeCalls ?? (snapshot.availability.realTimeCallsForbidden ? "Sin permisos" : "Sin datos") }}</div>
        <div v-if="snapshot.availability.realTimeCalls && activeCallsTotal !== null" class="summary-ring" :style="ringStyle(inboundShare, 'var(--green)')" role="img" :aria-label="`${inboundShare.toFixed(1)}% de las llamadas en curso son entrantes`"></div>
      </div>
      <div class="metric-detail">{{ activeCallsTotal === null ? "Actividad en tiempo real" : activeCallsTotal === 0 ? "Sin llamadas en curso" : `${inboundShare.toFixed(1)}% del tráfico en curso` }}</div>
    </article>
    <article class="metric-card summary-kpi tone-cyan">
      <div class="metric-heading"><span>Salientes en curso</span><Activity :size="17" /></div>
      <div class="summary-kpi-main">
        <div class="metric-value">{{ snapshot.summary.outboundRealTimeCalls ?? (snapshot.availability.realTimeCallsForbidden ? "Sin permisos" : "Sin datos") }}</div>
        <div v-if="snapshot.availability.realTimeCalls && activeCallsTotal !== null" class="summary-ring" :style="ringStyle(outboundShare, 'var(--cyan)')" role="img" :aria-label="`${outboundShare.toFixed(1)}% de las llamadas en curso son salientes`"></div>
      </div>
      <div class="metric-detail">{{ activeCallsTotal === null ? "Actividad en tiempo real" : activeCallsTotal === 0 ? "Sin llamadas en curso" : `${outboundShare.toFixed(1)}% del tráfico en curso` }}</div>
    </article>
    <article class="metric-card summary-kpi" :class="`tone-${slaTone}`">
      <div class="metric-heading"><span>Nivel de servicio</span><ShieldCheck :size="17" /></div>
      <div class="summary-kpi-main">
        <div class="metric-value">{{ snapshot.summary.slaPercent === null ? (snapshot.availability.analyticsForbidden ? "Sin permisos" : "Sin datos") : `${snapshot.summary.slaPercent.toFixed(1)}%` }}</div>
        <div v-if="snapshot.summary.slaPercent !== null" class="summary-ring" :style="ringStyle(snapshot.summary.slaPercent, slaTone === 'green' ? 'var(--green)' : slaTone === 'amber' ? 'var(--amber)' : 'var(--red)')" role="img" :aria-label="`Nivel de servicio ${snapshot.summary.slaPercent.toFixed(1)}%`"></div>
      </div>
      <div class="metric-detail">Nivel de servicio · últimas 24 h</div>
    </article>
    <article class="metric-card summary-kpi">
      <div class="metric-heading"><span>Agentes activos</span><Users :size="17" /></div>
      <div class="summary-kpi-main">
        <div class="metric-value">{{ snapshot.availability.agents ? agentsTotal : (snapshot.availability.agentsForbidden ? "Sin permisos" : "Sin datos") }}</div>
        <div v-if="snapshot.availability.agents" class="summary-ring" :style="ringStyle(agentAvailableShare, 'var(--green)')" role="img" :aria-label="`${agentAvailableShare.toFixed(1)}% de agentes disponibles`"></div>
      </div>
      <div class="metric-detail">{{ snapshot.availability.agents ? `${snapshot.summary.agents.available} disponibles · ${snapshot.summary.agents.offQueue} fuera de cola · ${agentAvailableShare.toFixed(1)}%` : "Estado de presencia" }}</div>
    </article>
    <article class="metric-card summary-kpi tone-cyan">
      <div class="metric-heading"><span>Tráfico 24 h</span><PhoneCall :size="17" /></div>
      <div class="metric-value">{{ snapshot.availability.analytics ? (snapshot.summary.offeredCalls ?? 0).toLocaleString("es-ES") : (snapshot.availability.analyticsForbidden ? "Sin permisos" : "Sin datos") }}</div>
      <div v-if="snapshot.availability.analytics" class="summary-traffic-chart" role="img" :aria-label="`${trafficBreakdown.answered} atendidas, ${trafficBreakdown.abandoned} abandonadas y ${trafficBreakdown.other} otras`">
        <i class="traffic-answered" :style="{ width: `${trafficBreakdown.answeredWidth}%` }"></i>
        <i class="traffic-abandoned" :style="{ width: `${trafficBreakdown.abandonedWidth}%` }"></i>
        <i class="traffic-other" :style="{ width: `${trafficBreakdown.otherWidth}%` }"></i>
      </div>
      <div v-if="snapshot.availability.analytics" class="summary-traffic-legend">
        <span><i class="traffic-answered"></i>Atendidas</span>
        <span><i class="traffic-abandoned"></i>Abandonadas</span>
        <span v-if="trafficBreakdown.other > 0"><i class="traffic-other"></i>Otras</span>
      </div>
      <div class="metric-detail">{{ snapshot.availability.analytics ? `Atendidas ${trafficBreakdown.answered.toLocaleString("es-ES")} · Abandonadas ${trafficBreakdown.abandoned.toLocaleString("es-ES")}${trafficBreakdown.other > 0 ? ` · Otras ${trafficBreakdown.other.toLocaleString("es-ES")}` : ""}` : "Sin datos de Analytics 24 h" }}</div>
    </article>
    <article class="metric-card summary-kpi">
      <div class="metric-heading"><span>ASA / AHT (24 h)</span><Clock3 :size="17" /></div>
      <div class="metric-value">{{ snapshot.summary.averageAnswerSeconds !== null ? formatWait(snapshot.summary.averageAnswerSeconds) : (snapshot.availability.analyticsForbidden ? "Sin permisos" : "Sin datos") }}</div>
      <div v-if="snapshot.summary.averageAnswerSeconds !== null || snapshot.summary.averageHandleSeconds !== null" class="summary-duration-chart">
        <div class="summary-duration-row">
          <span>ASA</span>
          <div class="summary-bar-track"><i :style="{ width: durationBarWidth(snapshot.summary.averageAnswerSeconds) }"></i></div>
        </div>
        <div class="summary-duration-row">
          <span>AHT</span>
          <div class="summary-bar-track"><i class="duration-aht" :style="{ width: durationBarWidth(snapshot.summary.averageHandleSeconds) }"></i></div>
        </div>
      </div>
      <div class="metric-detail">{{ snapshot.summary.averageHandleSeconds !== null ? `AHT promedio: ${formatWait(snapshot.summary.averageHandleSeconds)}` : "Sin datos de AHT" }}</div>
    </article>
  </div>

  <div class="section-title lower-title">
    <div><span class="eyebrow">VISIÓN CONSOLIDADA</span><h2>Salud por módulo</h2></div>
  </div>
  <div class="summary-modules-grid">
    <button type="button" class="panel summary-module-card" @click="emit('navigate', 'Telefonía y red')">
      <div class="summary-mod-head">
        <span class="summary-mod-title"><Radio :size="15" /> Telefonía y red</span>
        <StatusBadge :status="telephonyStatus" />
      </div>
      <strong>{{ snapshot.availability.trunks ? `${operativeTrunks}/${externalTrunks.length} troncales` : (snapshot.telephony.dataSource === 'Sin permisos' ? 'Sin permisos' : 'Sin datos') }}</strong>
      <small>
        {{ snapshot.availability.edges ? `${operativeEdges}/${snapshot.telephony.edges.length} Edges/Sites` : "Edges N/D" }}
        {{ snapshot.telephony.mosAverage !== null ? ` · MOS ${snapshot.telephony.mosAverage}` : "" }}
        {{ snapshot.telephony.latencyMs !== null ? ` · ${snapshot.telephony.latencyMs} ms` : "" }}
        {{ snapshot.telephony.packetLossPercent !== null ? ` · Loss ${snapshot.telephony.packetLossPercent}%` : "" }}
      </small>
    </button>

    <button type="button" class="panel summary-module-card" @click="emit('navigate', 'Certificados')">
      <div class="summary-mod-head">
        <span class="summary-mod-title"><ShieldAlert :size="15" /> Certificados</span>
        <StatusBadge :status="certStatus" />
      </div>
      <strong>{{ certAlerts.length === 0 ? "Vigentes" : `${certAlerts.length} con alerta` }}</strong>
      <small>{{ certAlerts.length === 0 ? "Sin vencimientos próximos" : certAlerts[0]?.message }}</small>
    </button>

    <button type="button" class="panel summary-module-card" @click="emit('navigate', 'Auditoría')">
      <div class="summary-mod-head">
        <span class="summary-mod-title"><ClipboardList :size="15" /> Auditoría 24 h</span>
        <StatusBadge :status="auditStatus" />
      </div>
      <strong>{{ snapshot.availability.recentChanges ? `${snapshot.recentChanges.length} eventos` : "Sin datos" }}</strong>
      <small>
        {{ snapshot.availability.recentChanges ? `${criticalAuditCount} críticos · ${warnAuditCount} advertencias` : (snapshot.recentChangesError ?? "Sin permisos de auditoría") }}
      </small>
    </button>

    <button type="button" class="panel summary-module-card" @click="emit('navigate', 'Alertas')">
      <div class="summary-mod-head">
        <span class="summary-mod-title"><AlertTriangle :size="15" /> Alertas activas</span>
        <StatusBadge :status="alertsStatus" />
      </div>
      <strong>{{ activeAlertsCount }} activas</strong>
      <small>{{ criticalAlertsCount }} críticas · {{ Math.max(0, activeAlertsCount - criticalAlertsCount) }} advertencias</small>
    </button>
  </div>
  <div class="content-grid">
    <article class="panel">
      <div class="panel-heading"><div><span class="eyebrow">DISTRIBUCIÓN</span><h3>Estado de agentes</h3></div><Users :size="18" /></div>
      <div class="agent-list">
        <div class="agent-row"><span><i class="legend-dot green"></i>En cola · Disponibles</span><strong>{{ snapshot.availability.agents ? snapshot.summary.agents.available : (snapshot.availability.agentsForbidden ? "Sin permisos" : "Sin datos") }}</strong></div>
        <div class="agent-row"><span><i class="legend-dot cyan"></i>Interactuando / comunicando</span><strong>{{ snapshot.availability.agents ? snapshot.summary.agents.onCall : (snapshot.availability.agentsForbidden ? "Sin permisos" : "Sin datos") }}</strong></div>
        <div class="agent-row"><span><i class="legend-dot amber"></i>En pausa</span><strong>{{ snapshot.availability.agents ? snapshot.summary.agents.onBreak : (snapshot.availability.agentsForbidden ? "Sin permisos" : "Sin datos") }}</strong></div>
        <div class="agent-row"><span><i class="legend-dot violet"></i>ACW</span><strong>{{ snapshot.availability.agents ? snapshot.summary.agents.acw : (snapshot.availability.agentsForbidden ? "Sin permisos" : "Sin datos") }}</strong></div>
        <div class="agent-row"><span><i class="legend-dot gray"></i>Fuera de cola (OFF_QUEUE)</span><strong>{{ snapshot.availability.agents ? snapshot.summary.agents.offQueue : (snapshot.availability.agentsForbidden ? "Sin permisos" : "Sin datos") }}</strong></div>
      </div>
      <div v-if="snapshot.availability.agents" class="agent-queue-note">
        En cola: {{ snapshot.summary.agents.onQueue }} · Fuera de cola: {{ snapshot.summary.agents.offQueue }}
      </div>
      <template v-if="snapshot.availability.agents">
        <div class="agent-bar">
          <span class="bar-green" :style="{ width: agentsTotal ? `${(snapshot.summary.agents.available / agentsTotal) * 100}%` : '0%' }"></span>
          <span class="bar-cyan" :style="{ width: agentsTotal ? `${(snapshot.summary.agents.onCall / agentsTotal) * 100}%` : '0%' }"></span>
          <span class="bar-amber" :style="{ width: agentsTotal ? `${(snapshot.summary.agents.onBreak / agentsTotal) * 100}%` : '0%' }"></span>
          <span class="bar-violet" :style="{ width: agentsTotal ? `${(snapshot.summary.agents.acw / agentsTotal) * 100}%` : '0%' }"></span>
        </div>
        <div
          v-if="snapshot.summary.agents.onCall > 0 && ((snapshot.summary.inboundRealTimeCalls ?? 0) + (snapshot.summary.outboundRealTimeCalls ?? 0)) === 0"
          class="agent-routing-note"
          role="status"
        >
          {{ snapshot.summary.agents.onCall }} agente(s) en INTERACTING/COMMUNICATING sin llamadas de voz activas: probable atención en medio digital (chat, WhatsApp/mensajería, email o callback).
        </div>
        <div
          v-if="snapshot.summary.agents.interactingOffline > 0"
          class="agent-routing-note"
          role="status"
        >
          {{ snapshot.summary.agents.interactingOffline }} en estado INTERACTING/COMMUNICATING con presencia OFFLINE.
          Verifica si la interacción sigue vigente en Genesys.
        </div>
      </template>
      <div v-else class="table-message">{{ snapshot.availability.agentsForbidden ? "Sin permisos OAuth para consultar presencia de agentes." : "Sin datos de presencia de agentes." }}</div>
    </article>
    <article class="panel">
      <div class="panel-heading">
        <div><span class="eyebrow">APIS</span><h3>Integraciones (Genesys Cloud)</h3></div>
        <StatusBadge :status="snapshot.integrations.services[0]?.status ?? 'Sin datos'" />
      </div>
      <div class="quality-stats">
        <div>
          <strong>{{ snapshot.integrations.services[0]?.successPercent == null ? "Sin datos" : `${snapshot.integrations.services[0].successPercent}%` }}</strong>
          <span>Disponibilidad</span>
        </div>
        <div>
          <strong>{{ snapshot.integrations.services[0]?.latencyMs == null ? "Sin datos" : `${snapshot.integrations.services[0].latencyMs} ms` }}</strong>
          <span>Latencia API</span>
        </div>
        <div>
          <strong>{{ snapshot.integrations.rateLimits.requestsPerMinute ?? 0 }}</strong>
          <span>Req/min</span>
        </div>
        <div>
          <strong>{{ (snapshot.integrations.rateLimits.errors429 ?? 0) + (snapshot.integrations.rateLimits.errors5xx ?? 0) }}</strong>
          <span>Errores 429/5xx</span>
        </div>
      </div>
    </article>
  </div>
  <article class="panel table-panel full-panel">
    <div class="panel-heading">
      <div>
        <span class="eyebrow">COLAS · DIAGNÓSTICO RÁPIDO</span>
        <h3>{{ queueFilterMode === "active" ? "Colas con actividad en tiempo real" : "Colas críticas" }}</h3>
      </div>
      <div class="panel-heading-actions">
        <div class="queue-filter-toggle" role="group" aria-label="Filtro de colas">
          <button
            type="button"
            class="queue-filter-btn"
            :class="{ active: queueFilterMode === 'active' }"
            @click="queueFilterMode = 'active'"
          >
            Con actividad ({{ snapshot.criticalQueues.length }})
          </button>
          <button
            type="button"
            class="queue-filter-btn"
            :class="{ active: queueFilterMode === 'critical' }"
            @click="queueFilterMode = 'critical'"
          >
            Críticas ({{ snapshot.criticalQueues.filter((q) => q.waiting > 0 || q.interactingAgents > 0).length }})
          </button>
        </div>
        <Headphones :size="18" />
      </div>
    </div>
    <div v-if="snapshot.availability.queueObservations" class="genesys-queue-summary" aria-label="Resumen en tiempo real de colas">
      <div class="gqs-item">
        <span class="gqs-label">Waiting</span>
        <div class="gqs-value-row">
          <strong>{{ snapshot.summary.waitingInteractions }}</strong>
          <span class="gqs-sub"><PhoneCall :size="12" /> {{ snapshot.summary.waitingInteractions }}</span>
        </div>
      </div>
      <div class="gqs-item">
        <span class="gqs-label">Interactions</span>
        <div class="gqs-value-row">
          <strong>{{ snapshot.summary.interactingCalls }}</strong>
          <span class="gqs-sub"><PhoneCall :size="12" /> {{ snapshot.summary.interactingCalls }}</span>
        </div>
      </div>
      <div class="gqs-item">
        <span class="gqs-label">Service Level % <small>Día</small></span>
        <div class="gqs-value-row">
          <strong :class="{ 'gqs-sla-warn': snapshot.summary.slaPercent !== null && snapshot.summary.slaPercent < 80 }">
            {{ snapshot.summary.slaPercent === null ? "—" : `${snapshot.summary.slaPercent}%` }}
          </strong>
        </div>
      </div>
      <div class="gqs-item">
        <span class="gqs-label">On Queue</span>
        <div class="gqs-value-row"><strong>{{ snapshot.summary.agents.onQueue }}</strong></div>
      </div>
      <div class="gqs-item">
        <span class="gqs-label">Off Queue</span>
        <div class="gqs-value-row"><strong>{{ snapshot.summary.agents.offQueue }}</strong></div>
      </div>
      <div class="gqs-item">
        <span class="gqs-label">Interacting</span>
        <div class="gqs-value-row"><strong>{{ snapshot.summary.agents.onCall }}</strong></div>
      </div>
      <div class="gqs-item">
        <span class="gqs-label">Idle</span>
        <div class="gqs-value-row"><strong>{{ snapshot.summary.agents.available }}</strong></div>
      </div>
      <div class="gqs-item">
        <span class="gqs-label">Pausa / ACW</span>
        <div class="gqs-value-row"><strong>{{ snapshot.summary.agents.onBreak }} / {{ snapshot.summary.agents.acw }}</strong></div>
      </div>
    </div>
    <div v-if="!snapshot.availability.queueObservations" class="table-message">{{ snapshot.availability.queueObservationsForbidden ? "Sin permisos OAuth para consultar observaciones de colas." : "Sin datos de observaciones de colas." }}</div>
    <div v-else-if="!displayedQueues.length" class="table-message">
      {{ queueFilterMode === "critical" ? "No hay colas críticas reportadas." : "No hay colas con actividad en tiempo real." }}
    </div>
    <div v-else class="data-table critical-queues-table">
      <div class="table-head">
        <span>Cola</span>
        <span>Esperando</span>
        <span>EWT</span>
        <span>SLA</span>
        <span>Disponible</span>
        <span>Llamada</span>
        <span>Pausa</span>
        <span>ACW</span>
      </div>
      <div v-for="queue in displayedQueues" :key="queue.queueId" class="table-row">
        <strong>{{ queue.name }}</strong>
        <span>{{ queue.waiting }}</span>
        <span>{{ formatWait(queue.longestWaitingSeconds) }}</span>
        <span>{{ queue.slaPercent === null ? "Sin datos" : `${queue.slaPercent}%` }}</span>
        <span>{{ queue.availableAgents }}</span>
        <span>{{ queue.interactingAgents }}</span>
        <span>{{ queue.onBreakAgents }}</span>
        <span>{{ queue.acwAgents }}</span>
      </div>
    </div>
  </article>
</template>
