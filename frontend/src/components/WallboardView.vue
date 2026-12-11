<script setup lang="ts">
import { computed } from "vue";
import type { ServiceStatus, WallboardCard } from "../types";
import type { WallboardFilter, WallboardSort } from "../composables/useOperationsWallboard";
import { formatWait } from "../utils/formatters";

const props = defineProps<{
  cards: WallboardCard[];
  visibleCards: WallboardCard[];
  regions: string[];
  sortBy: WallboardSort;
  filterBy: WallboardFilter;
  regionFilter: string;
  normalizeStatus: (status: string) => ServiceStatus;
  statusClass: (status: string) => string;
  formatAlertCount: (card: WallboardCard) => string;
}>();

const emit = defineEmits<{
  "update:sortBy": [value: WallboardSort];
  "update:filterBy": [value: WallboardFilter];
  "update:regionFilter": [value: string];
  selectOrganization: [organizationId: string];
  closeGlobal: [];
}>();

interface DonutSegment {
  key: string;
  label: string;
  value: number;
  color: string;
  dashArray: string;
  dashOffset: number;
}

const DONUT_CIRCUMFERENCE = 2 * Math.PI * 36; // r = 36 -> ~226.195
const MINI_DONUT_CIRCUMFERENCE = 2 * Math.PI * 22; // r = 22 -> ~138.23
const SLA_RING_CIRCUMFERENCE = 2 * Math.PI * 19; // r = 19 -> ~119.38

function buildDonutSegments(
  items: Array<{ key: string; label: string; value: number; color: string }>,
  circumference: number
): DonutSegment[] {
  const total = items.reduce((sum, item) => sum + Math.max(0, item.value), 0);
  if (total <= 0) return [];
  let offset = 0;
  return items
    .filter((item) => item.value > 0)
    .map((item) => {
      const len = (item.value / total) * circumference;
      const seg: DonutSegment = {
        key: item.key,
        label: item.label,
        value: item.value,
        color: item.color,
        dashArray: `${len} ${circumference - len}`,
        dashOffset: -offset
      };
      offset += len;
      return seg;
    });
}

const globalTotals = computed(() => {
  let operative = 0;
  let degraded = 0;
  let critical = 0;
  let noData = 0;
  let waiting = 0;
  let interacting = 0;
  let offered = 0;
  let answered = 0;
  let abandoned = 0;
  let agentsAvailable = 0;
  let agentsOnCall = 0;
  let agentsAcw = 0;
  let agentsOnBreak = 0;
  let alerts = 0;
  let criticalAlerts = 0;
  let slaNumerator = 0;
  let slaDenominator = 0;
  let analyticsOrgs = 0;
  let queueOrgs = 0;
  let agentOrgs = 0;
  let alertOrgs = 0;

  for (const card of props.cards) {
    const status = props.normalizeStatus(card.overallStatus);
    if (status === "Operativo") operative++;
    else if (status === "Degradado") degraded++;
    else if (status === "Crítico") critical++;
    else noData++;

    if (card.availability.queueObservations) {
      queueOrgs++;
      waiting += card.waitingInteractions;
    }
    if (card.inboundRealTimeCalls !== null && card.outboundRealTimeCalls !== null) {
      interacting += card.inboundRealTimeCalls + card.outboundRealTimeCalls;
    } else if (card.availability.queueObservations) {
      interacting += card.interactingCalls;
    }

    if (card.availability.analytics) {
      analyticsOrgs++;
      offered += card.offeredCalls;
      answered += card.answeredCalls;
      abandoned += card.abandonedCalls;
      slaNumerator += card.slaNumerator;
      slaDenominator += card.slaDenominator;
    }

    if (card.availability.agents) {
      agentOrgs++;
      agentsAvailable += card.agents.available;
      agentsOnCall += card.agents.onCall;
      agentsAcw += card.agents.acw;
      agentsOnBreak += card.agents.onBreak;
    }

    if (card.availability.alerts) {
      alertOrgs++;
      alerts += card.alertsCount;
      criticalAlerts += card.criticalAlertsCount;
    }
  }

  const agentsTotal = agentsAvailable + agentsOnCall + agentsAcw + agentsOnBreak;
  const avgSla =
    slaDenominator > 0 ? Number(((slaNumerator / slaDenominator) * 100).toFixed(1)) : null;

  return {
    totalOrgs: props.cards.length,
    operative,
    degraded,
    critical,
    noData,
    waiting,
    interacting,
    offered,
    answered,
    abandoned,
    agentsAvailable,
    agentsOnCall,
    agentsAcw,
    agentsOnBreak,
    agentsTotal,
    alerts,
    criticalAlerts,
    avgSla,
    analyticsOrgs,
    queueOrgs,
    agentOrgs,
    alertOrgs
  };
});

const globalAgentDonut = computed(() =>
  buildDonutSegments(
    [
      { key: "avail", label: "Disponibles", value: globalTotals.value.agentsAvailable, color: "#16a34a" },
      { key: "call", label: "En llamada", value: globalTotals.value.agentsOnCall, color: "#0b3d94" },
      { key: "acw", label: "ACW", value: globalTotals.value.agentsAcw, color: "#d97706" },
      { key: "break", label: "Pausa", value: globalTotals.value.agentsOnBreak, color: "#94a3b8" }
    ],
    DONUT_CIRCUMFERENCE
  )
);

const globalHealthDonut = computed(() =>
  buildDonutSegments(
    [
      { key: "op", label: "Operativas", value: globalTotals.value.operative, color: "#16a34a" },
      { key: "deg", label: "Degradadas", value: globalTotals.value.degraded, color: "#d97706" },
      { key: "crit", label: "Críticas", value: globalTotals.value.critical, color: "#dc2626" },
      { key: "nodata", label: "Sin datos", value: globalTotals.value.noData, color: "#94a3b8" }
    ],
    DONUT_CIRCUMFERENCE
  )
);

const barChartOrgs = computed(() => props.visibleCards);

const maxTrafficChart = computed(() =>
  Math.max(
    1,
    ...barChartOrgs.value
      .filter((c) => c.availability.analytics)
      .map((c) => Math.max(c.offeredCalls, c.answeredCalls + c.abandonedCalls))
  )
);

function totalAgents(card: WallboardCard): number {
  if (!card.availability.agents) return 0;
  const a = card.agents;
  if (!a) return 0;
  return a.available + a.onCall + a.acw + a.onBreak;
}

function cardAgentDonut(card: WallboardCard): DonutSegment[] {
  if (!card.availability.agents) return [];
  const a = card.agents ?? { available: 0, onCall: 0, acw: 0, onBreak: 0 };
  return buildDonutSegments(
    [
      { key: "avail", label: "Disp", value: a.available, color: "#16a34a" },
      { key: "call", label: "Llamada", value: a.onCall, color: "#0b3d94" },
      { key: "acw", label: "ACW", value: a.acw, color: "#d97706" },
      { key: "break", label: "Pausa", value: a.onBreak, color: "#94a3b8" }
    ],
    MINI_DONUT_CIRCUMFERENCE
  );
}

function slaRingDash(sla: number | null): string {
  if (sla === null) return `0 ${SLA_RING_CIRCUMFERENCE}`;
  const pct = Math.min(100, Math.max(0, sla));
  const filled = (pct / 100) * SLA_RING_CIRCUMFERENCE;
  return `${filled} ${SLA_RING_CIRCUMFERENCE - filled}`;
}

function slaColor(sla: number | null): string {
  if (sla === null) return "#94a3b8";
  if (sla >= 80) return "#16a34a";
  if (sla >= 60) return "#d97706";
  return "#dc2626";
}

function slaToneClass(sla: number | null): string {
  if (sla === null) return "";
  if (sla >= 80) return "wb-tone-ok";
  if (sla >= 60) return "wb-tone-warn";
  return "wb-tone-error";
}

function mosToneClass(mos: number | null): string {
  if (mos === null) return "";
  if (mos >= 4.0) return "wb-tone-ok";
  if (mos >= 3.5) return "wb-tone-warn";
  return "wb-tone-error";
}

function barPct(value: number, max: number): string {
  if (!max || value <= 0) return "0%";
  return `${Math.min(100, Math.max(0, Math.round((value / max) * 10_000) / 100))}%`;
}

function formatUpdatedAt(timestamp: string | null): string {
  return timestamp ? `Actualizado ${new Date(timestamp).toLocaleTimeString()}` : "Sin actualización";
}

function forbiddenSources(card: WallboardCard): string[] {
  const sources: string[] = [];
  if (card.availability.analyticsForbidden) sources.push("Analytics");
  if (card.availability.queueObservationsForbidden && !card.availability.analyticsForbidden) sources.push("Colas");
  if (card.availability.agentsForbidden) sources.push("Agentes");
  if (card.availability.realTimeCallsForbidden && !card.availability.analyticsForbidden) sources.push("Llamadas activas");
  if (card.availability.trunksForbidden) sources.push("Troncales");
  if (card.availability.edgesForbidden) sources.push("Edges");
  return sources;
}

function unavailableSources(card: WallboardCard): string[] {
  const sources: string[] = [];
  if (!card.availability.analytics && !card.availability.analyticsForbidden) sources.push("Analytics");
  if (!card.availability.queueObservations && !card.availability.queueObservationsForbidden) sources.push("Colas");
  if (!card.availability.agents && !card.availability.agentsForbidden) sources.push("Agentes");
  if (!card.availability.realTimeCalls && !card.availability.realTimeCallsForbidden) sources.push("Llamadas activas");
  if (!card.availability.voiceQuality && !card.availability.realTimeCallsForbidden && !card.availability.analyticsForbidden) sources.push("Calidad de voz");
  if (!card.availability.trunks && !card.availability.trunksForbidden) sources.push("Troncales");
  if (!card.availability.edges && !card.availability.edgesForbidden) sources.push("Edges");
  if (!card.availability.alerts) sources.push("Alertas");
  if (!card.availability.recentChanges) sources.push("Auditoría");
  return sources;
}

function cardActiveCalls(card: WallboardCard): number | null {
  if (card.inboundRealTimeCalls !== null && card.outboundRealTimeCalls !== null) {
    return card.inboundRealTimeCalls + card.outboundRealTimeCalls;
  }
  if (card.availability.queueObservations) return card.interactingCalls;
  return null;
}
function trafficScale(card: WallboardCard): number {
  return Math.max(1, card.offeredCalls, card.answeredCalls + card.abandonedCalls);
}
</script>

<template>
  <section class="wallboard">
    <div class="section-title">
      <div>
        <span class="eyebrow">WALLBOARD · TODOS LOS CLIENTES</span>
        <h2>Estado consolidado</h2>
      </div>
      <button class="primary-button" @click="emit('closeGlobal')">Ver organización actual</button>
    </div>

    <div class="wb-global-strip">
      <div class="wb-global-kpi">
        <span>Organizaciones monitoreadas</span>
        <strong>{{ globalTotals.totalOrgs }}</strong>
        <small>{{ globalTotals.operative }} op · {{ globalTotals.degraded }} deg · {{ globalTotals.critical }} crít</small>
      </div>
      <div class="wb-global-kpi">
        <span>En espera (global)</span>
        <strong>{{ globalTotals.queueOrgs ? globalTotals.waiting.toLocaleString() : "—" }}</strong>
        <small>{{ globalTotals.queueOrgs ? `${globalTotals.interacting.toLocaleString()} activas` : "Sin datos de actividad" }} · datos {{ globalTotals.queueOrgs }}/{{ globalTotals.totalOrgs }}</small>
      </div>
      <div class="wb-global-kpi">
        <span>Tráfico 24h</span>
        <strong>{{ globalTotals.analyticsOrgs ? globalTotals.offered.toLocaleString() : "—" }}</strong>
        <small>{{ globalTotals.analyticsOrgs ? `Atend: ${globalTotals.answered.toLocaleString()} · Aband: ${globalTotals.abandoned.toLocaleString()}` : "Sin datos de Analytics" }} · datos {{ globalTotals.analyticsOrgs }}/{{ globalTotals.totalOrgs }}</small>
      </div>
      <div class="wb-global-kpi">
        <span>Agentes con estado conocido</span>
        <strong>{{ globalTotals.agentOrgs ? globalTotals.agentsTotal : "—" }}</strong>
        <small>{{ globalTotals.agentOrgs ? `${globalTotals.agentsAvailable} disp · ${globalTotals.agentsOnCall} en llamada` : "Sin datos de presencia" }} · datos {{ globalTotals.agentOrgs }}/{{ globalTotals.totalOrgs }}</small>
      </div>
      <div class="wb-global-kpi">
        <span>Alertas activas</span>
        <strong :class="globalTotals.criticalAlerts > 0 ? 'wb-tone-error' : ''">{{ globalTotals.alertOrgs ? globalTotals.alerts : "—" }}</strong>
        <small>{{ globalTotals.criticalAlerts }} críticas · SLA global ponderado: {{ globalTotals.avgSla !== null ? `${globalTotals.avgSla}%` : "—" }} · alertas {{ globalTotals.alertOrgs }}/{{ globalTotals.totalOrgs }}</small>
      </div>
    </div>

    <div class="wb-charts-grid">
      <article class="panel wb-chart-card">
        <div class="wb-chart-head">
          <span class="eyebrow">AGENT UTILIZATION · GLOBAL</span>
          <strong>Distribución de agentes</strong>
        </div>
        <div class="wb-donut-layout">
          <svg class="wb-donut-svg" viewBox="0 0 100 100" aria-label="Gráfico circular de agentes">
            <circle cx="50" cy="50" r="36" fill="none" stroke="#e8eef5" stroke-width="14" />
            <circle
              v-for="seg in globalAgentDonut"
              :key="seg.key"
              cx="50"
              cy="50"
              r="36"
              fill="none"
              :stroke="seg.color"
              stroke-width="14"
              :stroke-dasharray="seg.dashArray"
              :stroke-dashoffset="seg.dashOffset"
              transform="rotate(-90 50 50)"
            />
            <text x="50" y="48" text-anchor="middle" class="wb-donut-num">{{ globalTotals.agentOrgs ? globalTotals.agentsTotal : "—" }}</text>
            <text x="50" y="61" text-anchor="middle" class="wb-donut-sub">agentes</text>
          </svg>
          <div class="wb-donut-legend">
            <div><i class="wb-dot wb-dot-avail"></i><span>Disponibles</span><strong>{{ globalTotals.agentOrgs ? globalTotals.agentsAvailable : "—" }}</strong></div>
            <div><i class="wb-dot wb-dot-call"></i><span>En llamada</span><strong>{{ globalTotals.agentOrgs ? globalTotals.agentsOnCall : "—" }}</strong></div>
            <div><i class="wb-dot wb-dot-acw"></i><span>ACW</span><strong>{{ globalTotals.agentOrgs ? globalTotals.agentsAcw : "—" }}</strong></div>
            <div><i class="wb-dot wb-dot-break"></i><span>Pausa</span><strong>{{ globalTotals.agentOrgs ? globalTotals.agentsOnBreak : "—" }}</strong></div>
          </div>
        </div>
      </article>

      <article class="panel wb-chart-card">
        <div class="wb-chart-head">
          <span class="eyebrow">SALUD NOC · CLIENTES</span>
          <strong>Estado de organizaciones</strong>
        </div>
        <div class="wb-donut-layout">
          <svg class="wb-donut-svg" viewBox="0 0 100 100" aria-label="Gráfico circular de estado de organizaciones">
            <circle cx="50" cy="50" r="36" fill="none" stroke="#e8eef5" stroke-width="14" />
            <circle
              v-for="seg in globalHealthDonut"
              :key="seg.key"
              cx="50"
              cy="50"
              r="36"
              fill="none"
              :stroke="seg.color"
              stroke-width="14"
              :stroke-dasharray="seg.dashArray"
              :stroke-dashoffset="seg.dashOffset"
              transform="rotate(-90 50 50)"
            />
            <text x="50" y="48" text-anchor="middle" class="wb-donut-num">{{ globalTotals.totalOrgs }}</text>
            <text x="50" y="61" text-anchor="middle" class="wb-donut-sub">clientes</text>
          </svg>
          <div class="wb-donut-legend">
            <div><i class="wb-dot wb-dot-avail"></i><span>Operativas</span><strong>{{ globalTotals.operative }}</strong></div>
            <div><i class="wb-dot wb-dot-acw"></i><span>Degradadas</span><strong>{{ globalTotals.degraded }}</strong></div>
            <div><i class="wb-dot wb-dot-crit"></i><span>Críticas</span><strong>{{ globalTotals.critical }}</strong></div>
            <div><i class="wb-dot wb-dot-break"></i><span>Sin datos</span><strong>{{ globalTotals.noData }}</strong></div>
          </div>
        </div>
      </article>

      <article class="panel wb-chart-card wb-chart-wide">
        <div class="wb-chart-head">
          <span class="eyebrow">COMPARATIVO EN VIVO · BARRAS</span>
          <strong>SLA % y Tráfico 24h (Atendidas vs Abandonadas)</strong>
        </div>
        <div v-if="!barChartOrgs.length" class="table-message">Sin datos de tráfico o SLA en los filtros actuales.</div>
        <div v-else class="wb-bars-list">
          <div v-for="org in barChartOrgs" :key="`bar-${org.organizationId}`" class="wb-bar-row">
            <span class="wb-bar-name" :title="org.organizationName">{{ org.organizationName }}</span>
            <div class="wb-bar-track-group">
              <div class="wb-bar-track" title="SLA %">
                <div
                  class="wb-bar-fill"
                  :style="{ width: `${org.availability.analytics ? Math.min(100, Math.max(0, org.slaPercent ?? 0)) : 0}%`, background: slaColor(org.slaPercent) }"
                ></div>
              </div>
              <span class="wb-bar-val" :class="slaToneClass(org.slaPercent)">
                {{ org.availability.analytics && org.slaPercent !== null ? `${org.slaPercent.toFixed(0)}%` : "—" }}
              </span>
            </div>
            <div class="wb-bar-track-group">
              <div class="wb-bar-track wb-bar-stacked" :title="org.availability.analytics ? `Ofrecidas: ${org.offeredCalls} · Atendidas: ${org.answeredCalls} · Abandonadas: ${org.abandonedCalls}` : 'Analytics sin datos'">
                <div
                  v-if="org.availability.analytics"
                  class="wb-bar-ans"
                  :style="{ width: barPct(org.answeredCalls, maxTrafficChart) }"
                ></div>
                <div
                  v-if="org.availability.analytics"
                  class="wb-bar-abn"
                  :style="{ width: barPct(org.abandonedCalls, maxTrafficChart) }"
                ></div>
              </div>
              <span class="wb-bar-val">{{ org.availability.analytics ? org.offeredCalls.toLocaleString() : "—" }}</span>
            </div>
          </div>
          <div class="wb-bars-caption">
            <span><i class="wb-dot wb-dot-avail"></i> SLA ≥ 80% / Atendidas</span>
            <span><i class="wb-dot wb-dot-acw"></i> SLA 60–79%</span>
            <span><i class="wb-dot wb-dot-crit"></i> SLA &lt; 60% / Abandonadas</span>
          </div>
        </div>
      </article>
    </div>

    <div class="wallboard-controls">
      <label>
        <span>Mostrar</span>
        <select
          :value="filterBy"
          aria-label="Filtrar organizaciones"
          @change="emit('update:filterBy', ($event.target as HTMLSelectElement).value as WallboardFilter)"
        >
          <option value="all">Todas</option>
          <option value="alerts">Con alertas</option>
          <option value="degraded">Degradadas / críticas / sin datos</option>
        </select>
      </label>
      <label>
        <span>Ordenar</span>
        <select
          :value="sortBy"
          aria-label="Ordenar organizaciones"
          @change="emit('update:sortBy', ($event.target as HTMLSelectElement).value as WallboardSort)"
        >
          <option value="severity">Por severidad</option>
          <option value="alerts">Por alertas</option>
          <option value="name">Por nombre</option>
        </select>
      </label>
      <label>
        <span>Región</span>
        <select
          :value="regionFilter"
          aria-label="Filtrar por región"
          @change="emit('update:regionFilter', ($event.target as HTMLSelectElement).value)"
        >
          <option value="">Todas las regiones</option>
          <option v-for="region in regions" :key="region" :value="region">{{ region }}</option>
        </select>
      </label>
    </div>

    <div v-if="!visibleCards.length" class="table-message">
      No hay organizaciones que coincidan con los filtros seleccionados.
    </div>

    <div class="wallboard-grid wallboard-grid-rich">
      <button
        v-for="org in visibleCards"
        :key="org.organizationId"
        class="wallboard-card wallboard-card-rich"
        @click="emit('selectOrganization', org.organizationId)"
      >
        <div class="wallboard-card-heading">
          <div>
            <strong>{{ org.organizationName }}</strong>
            <span class="wb-card-sub">{{ org.region }} · {{ org.ambiente }} · {{ formatUpdatedAt(org.generatedAt) }}</span>
          </div>
          <div class="wb-card-badges">
            <span class="cipher-chip" :class="org.criticalAlertsCount > 0 ? 'wb-chip-error' : ''">
              {{ formatAlertCount(org) }}
            </span>
            <span class="status-badge" :class="statusClass(org.overallStatus)">
              {{ normalizeStatus(org.overallStatus) }}
            </span>
          </div>
        </div>
        <div v-if="forbiddenSources(org).length" class="table-message wb-card-error">
          Sin permisos OAuth para {{ forbiddenSources(org).join(" · ") }}.
        </div>
        <div v-if="unavailableSources(org).length" class="table-message wb-card-error">
          Sin datos de {{ unavailableSources(org).join(" · ") }}; no se incluyen como cero.
        </div>

        <div v-if="org.error" class="table-message table-error wb-card-error">{{ org.error }}</div>

        <template v-else>
          <div class="wb-card-visuals">
            <div class="wb-mini-donut-box">
              <svg class="wb-sla-ring" viewBox="0 0 48 48" aria-label="SLA circular">
                <circle cx="24" cy="24" r="19" fill="none" stroke="#e8eef5" stroke-width="6" />
                <circle
                  cx="24"
                  cy="24"
                  r="19"
                  fill="none"
                  :stroke="slaColor(org.slaPercent)"
                  stroke-width="6"
                  stroke-linecap="round"
                  :stroke-dasharray="slaRingDash(org.slaPercent)"
                  transform="rotate(-90 24 24)"
                />
                <text x="24" y="27" text-anchor="middle" class="wb-sla-ring-text">
                  {{ org.slaPercent === null ? "—" : `${org.slaPercent.toFixed(0)}%` }}
                </text>
              </svg>
              <span>SLA</span>
            </div>

            <div class="wb-mini-donut-box">
              <svg class="wb-mini-donut" viewBox="0 0 60 60" aria-label="Agentes circular">
                <circle cx="30" cy="30" r="22" fill="none" stroke="#e8eef5" stroke-width="8" />
                <circle
                  v-for="seg in cardAgentDonut(org)"
                  :key="seg.key"
                  cx="30"
                  cy="30"
                  r="22"
                  fill="none"
                  :stroke="seg.color"
                  stroke-width="8"
                  :stroke-dasharray="seg.dashArray"
                  :stroke-dashoffset="seg.dashOffset"
                  transform="rotate(-90 30 30)"
                />
                <text x="30" y="34" text-anchor="middle" class="wb-mini-donut-text">{{ org.availability.agents ? totalAgents(org) : "—" }}</text>
              </svg>
              <span>Agentes</span>
            </div>

            <div class="wb-traffic-bar-box">
              <div class="wb-traffic-bar-labels">
                <span>Tráfico 24h: <strong>{{ org.availability.analytics ? org.offeredCalls.toLocaleString() : "—" }}</strong></span>
                <small>Atend {{ org.availability.analytics ? org.answeredCalls.toLocaleString() : "—" }} · Aband {{ org.availability.analytics ? org.abandonedCalls.toLocaleString() : "—" }}</small>
              </div>
              <div class="wb-bar-track wb-bar-stacked">
                <div
                  class="wb-bar-ans"
                  :style="{ width: barPct(org.answeredCalls, trafficScale(org)) }"
                ></div>
                <div
                  class="wb-bar-abn"
                  :style="{ width: barPct(org.abandonedCalls, trafficScale(org)) }"
                ></div>
              </div>
              <div class="wb-agents-mini-legend">
                <span><i class="wb-dot wb-dot-avail"></i>D {{ org.availability.agents ? org.agents.available : "—" }}</span>
                <span><i class="wb-dot wb-dot-call"></i>L {{ org.availability.agents ? org.agents.onCall : "—" }}</span>
                <span><i class="wb-dot wb-dot-acw"></i>A {{ org.availability.agents ? org.agents.acw : "—" }}</span>
                <span><i class="wb-dot wb-dot-break"></i>P {{ org.availability.agents ? org.agents.onBreak : "—" }}</span>
              </div>
            </div>
          </div>

          <div class="wb-kpi-row">
            <div class="wb-kpi-box">
              <span>En espera</span>
              <strong :class="org.waitingInteractions > 0 ? 'wb-tone-warn' : ''">{{ org.availability.queueObservations ? org.waitingInteractions : "—" }}</strong>
            </div>
            <div class="wb-kpi-box">
              <span>Mayor esp.</span>
              <strong>{{ org.availability.queueObservations ? formatWait(org.maxWaitSeconds) : "—" }}</strong>
            </div>
            <div class="wb-kpi-box">
              <span>ASA</span>
              <strong>{{ org.averageAnswerSeconds === null ? "—" : formatWait(org.averageAnswerSeconds) }}</strong>
            </div>
            <div class="wb-kpi-box">
              <span>AHT</span>
              <strong>{{ org.averageHandleSeconds === null ? "—" : formatWait(org.averageHandleSeconds) }}</strong>
            </div>
            <div class="wb-kpi-box">
              <span>Activas</span>
              <strong>{{ cardActiveCalls(org) ?? "—" }}</strong>
            </div>
            <div class="wb-kpi-box">
              <span :title="org.availability.realTimeSampleTruncated ? `Muestra de ${org.availability.realTimeSampleSize} de ${org.availability.realTimeSampleTotal ?? 'total desconocido'} interacciones` : 'Métrica de calidad de voz de las interacciones consultadas'">
                {{ org.availability.realTimeSampleTruncated ? `MOS · muestra ${org.availability.realTimeSampleSize}/${org.availability.realTimeSampleTotal ?? "+"}` : "MOS" }}
              </span>
              <strong :class="mosToneClass(org.mosAverage)">
                {{ !org.availability.voiceQuality || org.mosAverage === null ? "—" : org.mosAverage.toFixed(2) }}
              </strong>
            </div>
          </div>

          <div class="wb-infra-row">
            <span>
              Troncales:
              <strong v-if="org.telephonyDataSource === 'Sin permisos' && org.trunksTotal === 0" class="wb-tone-warn">Sin perm.</strong>
              <strong v-else-if="!org.availability.trunks" class="wb-tone-warn">Sin datos</strong>
              <strong v-else :class="org.trunksTotal > 0 && org.trunksOperative < org.trunksTotal ? 'wb-tone-error' : ''">
                {{ org.trunksOperative }}/{{ org.trunksTotal }}
              </strong>
            </span>
            <span>
              Edges:
              <strong v-if="org.telephonyDataSource === 'Sin permisos' && org.edgesTotal === 0" class="wb-tone-warn">Sin perm.</strong>
              <strong v-else-if="!org.availability.edges" class="wb-tone-warn">Sin datos</strong>
              <strong v-else :class="org.edgesTotal > 0 && org.edgesOperative < org.edgesTotal ? 'wb-tone-error' : ''">
                {{ org.edgesOperative }}/{{ org.edgesTotal }}
              </strong>
            </span>
            <span :title="`Telemetría local de Genesys desde ${new Date(org.apiTelemetryWindowStartedAt).toLocaleTimeString()}`">API 1 min 429/5xx: <strong :class="org.errors429 + org.errors5xx > 0 ? 'wb-tone-error' : ''">{{ org.errors429 }}/{{ org.errors5xx }}</strong></span>
          </div>

          <div v-if="org.topQueues.length" class="wb-queues">
            <div class="wb-queue-head">
              <span>Cola</span>
              <span>Esp</span>
              <span>Máx</span>
              <span>Ag (D/L)</span>
              <span>SLA</span>
            </div>
            <div v-for="q in org.topQueues" :key="q.name" class="wb-queue-row">
              <strong class="wb-queue-name" :title="q.name">{{ q.name }}</strong>
              <span>{{ q.waiting }}</span>
              <span>{{ formatWait(q.longestWaitingSeconds) }}</span>
              <span>{{ q.availableAgents }}/{{ q.interactingAgents }}</span>
              <span :class="slaToneClass(q.slaPercent)">
                {{ q.slaPercent === null ? "—" : `${q.slaPercent.toFixed(0)}%` }}
              </span>
            </div>
          </div>
          <div v-else-if="!org.availability.queueObservations" class="wb-queues-empty">{{ org.availability.queueObservationsForbidden ? "Sin permisos OAuth para observaciones de colas" : "Sin datos de observaciones de colas" }}</div>
          <div v-else class="wb-queues-empty">Sin colas críticas activas</div>
        </template>
      </button>
    </div>
  </section>
</template>
