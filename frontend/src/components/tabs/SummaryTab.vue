<script setup lang="ts">
import { computed } from "vue";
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
import MetricCard from "../MetricCard.vue";
import StatusBadge from "../StatusBadge.vue";

const props = defineProps<{
  snapshot: MonitoringSnapshot;
  activeAlertsCount: number;
}>();

const emit = defineEmits<{
  navigate: [tab: string];
}>();

const agentsTotal = computed(() => {
  const agents = props.snapshot.summary.agents;
  return agents.available + agents.onCall + agents.onBreak + agents.acw;
});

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
const healthRingStyle = computed(() => {
  const sla = props.snapshot.summary.slaPercent;
  const pct = sla === null ? 0 : Math.min(100, Math.max(0, sla));
  const color =
    props.snapshot.overallStatus === "Crítico"
      ? "var(--red)"
      : props.snapshot.overallStatus === "Degradado"
        ? "var(--amber)"
        : "var(--green)";
  return {
    background: `conic-gradient(${color} 0 ${pct}%, #253440 ${pct}% 100%)`
  };
});
</script>

<template>
  <div class="section-title">
    <div><span class="eyebrow">CONTACT CENTER</span><h2>Resumen operativo</h2></div>
    <span class="sample-note"><span class="live-pulse"></span> Datos reales de Genesys Cloud</span>
  </div>
  <div class="metrics-grid">
    <MetricCard
      label="Llamadas en espera"
      :value="snapshot.availability.queueObservations ? snapshot.summary.waitingInteractions : (snapshot.availability.queueObservationsForbidden ? 'Sin permisos' : 'Sin datos')"
      :icon="Headphones"
    />
    <MetricCard
      label="Espera máxima actual"
      :value="snapshot.availability.queueObservations ? formatWait(snapshot.summary.maxWaitSeconds) : (snapshot.availability.queueObservationsForbidden ? 'Sin permisos' : 'Sin datos')"
      :icon="Clock3"
      tone="amber"
    />
    <MetricCard
      label="Entrantes activas"
      :value="snapshot.summary.inboundRealTimeCalls ?? (snapshot.availability.realTimeCallsForbidden ? 'Sin permisos' : 'Sin datos')"
      :icon="Headphones"
      tone="green"
    />
    <MetricCard
      label="Salientes activas"
      :value="snapshot.summary.outboundRealTimeCalls ?? (snapshot.availability.realTimeCallsForbidden ? 'Sin permisos' : 'Sin datos')"
      :icon="Activity"
      tone="cyan"
    />
    <MetricCard
      label="Nivel de servicio"
      :value="snapshot.summary.slaPercent === null ? (snapshot.availability.analyticsForbidden ? 'Sin permisos' : 'Sin datos') : snapshot.summary.slaPercent"
      :unit="snapshot.summary.slaPercent === null ? undefined : '%'"
      :icon="ShieldCheck"
      :tone="slaTone"
    />
    <MetricCard
      label="Agentes activos"
      :value="snapshot.availability.agents ? agentsTotal : (snapshot.availability.agentsForbidden ? 'Sin permisos' : 'Sin datos')"
      :detail="snapshot.availability.agents ? `${snapshot.summary.agents.available} disponibles` : (snapshot.availability.agentsForbidden ? 'Sin permisos de presencia' : 'Sin datos de presencia')"
      :icon="Users"
    />
    <MetricCard
      label="Tráfico 24 h"
      :value="snapshot.availability.analytics ? (snapshot.summary.offeredCalls ?? 0).toLocaleString() : (snapshot.availability.analyticsForbidden ? 'Sin permisos' : 'Sin datos')"
      :detail="snapshot.availability.analytics ? `Atend: ${(snapshot.summary.answeredCalls ?? 0).toLocaleString()} · Aband: ${(snapshot.summary.abandonedCalls ?? 0).toLocaleString()}` : 'Sin datos de Analytics 24 h'"
      :icon="PhoneCall"
      tone="cyan"
    />
    <MetricCard
      label="ASA / AHT (24 h)"
      :value="snapshot.summary.averageAnswerSeconds !== null ? formatWait(snapshot.summary.averageAnswerSeconds) : (snapshot.availability.analyticsForbidden ? 'Sin permisos' : 'Sin datos')"
      :detail="snapshot.summary.averageHandleSeconds !== null ? `AHT promedio: ${formatWait(snapshot.summary.averageHandleSeconds)}` : 'Sin datos de AHT'"
      :icon="Clock3"
    />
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
        <div class="agent-row"><span><i class="legend-dot green"></i>Disponibles</span><strong>{{ snapshot.availability.agents ? snapshot.summary.agents.available : (snapshot.availability.agentsForbidden ? "Sin permisos" : "Sin datos") }}</strong></div>
        <div class="agent-row"><span><i class="legend-dot cyan"></i>En llamada</span><strong>{{ snapshot.availability.agents ? snapshot.summary.agents.onCall : (snapshot.availability.agentsForbidden ? "Sin permisos" : "Sin datos") }}</strong></div>
        <div class="agent-row"><span><i class="legend-dot amber"></i>En pausa</span><strong>{{ snapshot.availability.agents ? snapshot.summary.agents.onBreak : (snapshot.availability.agentsForbidden ? "Sin permisos" : "Sin datos") }}</strong></div>
        <div class="agent-row"><span><i class="legend-dot violet"></i>ACW</span><strong>{{ snapshot.availability.agents ? snapshot.summary.agents.acw : (snapshot.availability.agentsForbidden ? "Sin permisos" : "Sin datos") }}</strong></div>
      </div>
      <div v-if="snapshot.availability.agents" class="agent-bar">
        <span class="bar-green" :style="{ width: agentsTotal ? `${(snapshot.summary.agents.available / agentsTotal) * 100}%` : '0%' }"></span>
        <span class="bar-cyan" :style="{ width: agentsTotal ? `${(snapshot.summary.agents.onCall / agentsTotal) * 100}%` : '0%' }"></span>
        <span class="bar-amber" :style="{ width: agentsTotal ? `${(snapshot.summary.agents.onBreak / agentsTotal) * 100}%` : '0%' }"></span>
        <span class="bar-violet" :style="{ width: agentsTotal ? `${(snapshot.summary.agents.acw / agentsTotal) * 100}%` : '0%' }"></span>
      </div>
      <div v-else class="table-message">{{ snapshot.availability.agentsForbidden ? "Sin permisos OAuth para consultar presencia de agentes." : "Sin datos de presencia de agentes." }}</div>
    </article>
    <article class="panel">
      <div class="panel-heading"><div><span class="eyebrow">SERVICIO</span><h3>Salud de la plataforma</h3></div><Activity :size="18" /></div>
      <div class="health-overview">
        <div class="health-ring" :style="healthRingStyle">
          <span>
            <strong>{{ snapshot.summary.slaPercent ?? "—" }}</strong>
            <small>{{ snapshot.summary.slaPercent === null ? (snapshot.availability.analyticsForbidden ? "Sin permisos" : "Sin datos") : "% SLA" }}</small>
          </span>
        </div>
        <div class="health-copy">
          <StatusBadge :status="snapshot.overallStatus" />
          <p>Visibilidad consolidada de colas, telefonía e integraciones.</p>
          <small>{{ activeAlertsCount }} alertas sin revisar</small>
        </div>
      </div>
    </article>
  </div>
  <article class="panel table-panel full-panel">
    <div class="panel-heading"><div><span class="eyebrow">COLAS · DIAGNÓSTICO RÁPIDO</span><h3>Colas críticas</h3></div><Headphones :size="18" /></div>
    <div v-if="!snapshot.availability.queueObservations" class="table-message">{{ snapshot.availability.queueObservationsForbidden ? "Sin permisos OAuth para consultar observaciones de colas." : "Sin datos de observaciones de colas." }}</div>
    <div v-else-if="!snapshot.criticalQueues.length" class="table-message">No hay colas críticas reportadas.</div>
    <div v-else class="data-table critical-queues-table">
      <div class="table-head"><span>Cola</span><span>Esperando</span><span>EWT</span><span>SLA</span><span>Agentes disponible / llamada / pausa / ACW</span></div>
      <div v-for="queue in snapshot.criticalQueues" :key="queue.queueId" class="table-row">
        <strong>{{ queue.name }}</strong>
        <span>{{ queue.waiting }}</span>
        <span>{{ formatWait(queue.longestWaitingSeconds) }}</span>
        <span>{{ queue.slaPercent === null ? "Sin datos" : `${queue.slaPercent}%` }}</span>
        <span>{{ queue.availableAgents }} / {{ queue.interactingAgents }} / {{ queue.onBreakAgents }} / {{ queue.acwAgents }}</span>
      </div>
    </div>
  </article>
  <div class="section-title lower-title">
    <div><span class="eyebrow">INFRAESTRUCTURA</span><h2>Telefonía e integraciones</h2></div>
    <button class="text-button" @click="emit('navigate', 'Telefonía y red')">Ver detalle <span>→</span></button>
  </div>
  <div class="content-grid">
    <article class="panel compact-panel">
      <div class="panel-heading"><div><span class="eyebrow">VOZ</span><h3>Calidad de audio</h3></div><AudioLines :size="18" /></div>
      <div class="quality-stats">
        <div><strong>{{ snapshot.telephony.mosAverage == null ? (snapshot.availability.realTimeCallsForbidden ? "Sin permisos" : "Sin datos") : snapshot.telephony.mosAverage }}</strong><span>MOS promedio</span></div>
        <div><strong>{{ snapshot.telephony.latencyMs == null ? (snapshot.availability.realTimeCallsForbidden ? "Sin permisos" : "Sin datos") : `${snapshot.telephony.latencyMs} ms` }}</strong><span>Latencia</span></div>
        <div><strong>{{ snapshot.telephony.jitterMs == null ? "N/D vía API" : `${snapshot.telephony.jitterMs} ms` }}</strong><span>Jitter</span></div>
        <div><strong>{{ snapshot.telephony.packetLossPercent == null ? (snapshot.availability.realTimeCallsForbidden ? "Sin permisos" : "Sin datos") : `${snapshot.telephony.packetLossPercent}%` }}</strong><span>Pérdida de paquetes</span></div>
      </div>
    </article>
    <article class="panel compact-panel">
      <div class="panel-heading"><div><span class="eyebrow">APIS</span><h3>Integraciones</h3></div><Network :size="18" /></div>
      <div class="integration-summary">
        <div v-for="service in snapshot.integrations.services" :key="service.name">
          <span>{{ service.name }}</span>
          <StatusBadge :status="service.status" />
        </div>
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
</template>
