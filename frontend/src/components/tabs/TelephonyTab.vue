<script setup lang="ts">
import { computed, ref } from "vue";
import {
  Activity,
  AlertTriangle,
  AudioLines,
  Clock3,
  Globe,
  Headphones,
  Network,
  PhoneIncoming,
  PhoneOutgoing,
  Radio,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  WifiOff
} from "@lucide/vue";
import type {
  IsolationVerdict,
  LegMediaSummary,
  MonitoringSnapshot,
  ServiceStatus,
  TelephonyDiagnosticsResult
} from "../../types";
import { formatTimeSeconds, formatWait } from "../../utils/formatters";
import MetricCard from "../MetricCard.vue";
import StatusBadge from "../StatusBadge.vue";

const props = defineProps<{
  snapshot: MonitoringSnapshot;
  diagnostics: TelephonyDiagnosticsResult | null;
  loading: boolean;
  error: string;
  windowHours: number;
}>();

const emit = defineEmits<{
  changeWindow: [hours: number];
  refreshNow: [];
  inspectConversation: [conversationId: string];
}>();

const srtpSearch = ref("");

const liveTrunkById = computed(() => {
  const map = new Map<string, TelephonyDiagnosticsResult["trunkTraffic"][number]>();
  for (const tt of props.diagnostics?.trunkTraffic ?? []) {
    map.set(tt.trunkId, tt);
  }
  return map;
});

function methodBadgeClass(method: string): string {
  if (method === "Traza SIP (Exacta)" || method === "Métricas Edge") return "method-exact";
  if (method === "Plan de Numeración" || method === "Ruta Saliente") return "method-route";
  return "method-muted";
}

const externalTrunks = computed(() =>
  props.snapshot.telephony.sipTrunks.filter((trunk) => trunk.trunkType === "EXTERNAL")
);
const operationalExternalTrunks = computed(() =>
  externalTrunks.value.filter((trunk) => trunk.status === "Operativo").length
);

// Trunk saturation tiers (thresholds: 90 / 95 / 100 %)
const trunks100 = computed(() =>
  externalTrunks.value.filter((t) => (t.saturationPercent ?? 0) >= 100)
);
const trunks95 = computed(() =>
  externalTrunks.value.filter((t) => (t.saturationPercent ?? 0) >= 95 && (t.saturationPercent ?? 0) < 100)
);
const trunks90 = computed(() =>
  externalTrunks.value.filter((t) => (t.saturationPercent ?? 0) >= 90 && (t.saturationPercent ?? 0) < 95)
);
const hasTrunkSaturationAlert = computed(() =>
  trunks100.value.length > 0 || trunks95.value.length > 0 || trunks90.value.length > 0
);

// Queue/agent saturation reason (non-trunk)
const callFlowSaturationReason = computed(() => {
  const { waitingInteractions, maxWaitSeconds, agents } = props.snapshot.summary;
  if (waitingInteractions > 0 && agents.available === 0) {
    return `Saturación en flujo de llamadas: ${waitingInteractions} en espera sin agentes disponibles.`;
  }
  if (waitingInteractions >= 10 || maxWaitSeconds >= 120) {
    return `Saturación en colas: ${waitingInteractions} llamadas en espera (máx. ${formatWait(maxWaitSeconds)}).`;
  }
  return "";
});

// Channel bar helpers
function satBarWidth(trunk: { concurrentChannels?: number | null; maxConcurrentCalls?: number | null }): string {
  if (!trunk.maxConcurrentCalls || !trunk.concurrentChannels) return "0%";
  return Math.min(100, Math.round((trunk.concurrentChannels / trunk.maxConcurrentCalls) * 100)) + "%";
}
function satBarClass(pct: number | null | undefined): string {
  if (pct == null) return "";
  if (pct >= 100) return "bar-100";
  if (pct >= 95) return "bar-95";
  if (pct >= 90) return "bar-90";
  if (pct >= 80) return "bar-80";
  return "bar-ok";
}

const filteredSrtpTrunks = computed(() => {
  const query = srtpSearch.value.trim().toLocaleLowerCase();
  return externalTrunks.value.filter(
    (trunk) =>
      !query ||
      trunk.name.toLocaleLowerCase().includes(query) ||
      trunk.trunkBaseName?.toLocaleLowerCase().includes(query)
  );
});

const totalInbound = computed(() =>
  externalTrunks.value.reduce((sum, t) => sum + (t.inboundCalls ?? 0), 0)
);
const totalOutbound = computed(() =>
  externalTrunks.value.reduce((sum, t) => sum + (t.outboundCalls ?? 0), 0)
);
const hasPerTrunkMetrics = computed(() =>
  externalTrunks.value.some((t) => t.inboundCalls != null || t.outboundCalls != null)
);

const edgeHealthByName = computed(() => {
  const map = new Map<string, TelephonyDiagnosticsResult["edgeMediaHealth"][number]>();
  for (const item of props.diagnostics?.edgeMediaHealth ?? []) {
    map.set(item.edgeName, item);
    if (item.edgeId) map.set(item.edgeId, item);
  }
  return map;
});

function mosToneClass(mos: number | null): string {
  if (mos === null) return "";
  if (mos < 3.6) return "tel-tone-crit";
  if (mos < 4.0) return "tel-tone-warn";
  return "tel-tone-ok";
}

function latencyToneClass(ms: number | null): string {
  if (ms === null) return "";
  if (ms > 300) return "tel-tone-crit";
  if (ms > 150) return "tel-tone-warn";
  return "tel-tone-ok";
}

function lossToneClass(pct: number | null): string {
  if (pct === null) return "";
  if (pct > 3) return "tel-tone-crit";
  if (pct > 1) return "tel-tone-warn";
  return "tel-tone-ok";
}

function pddToneClass(ms: number | null): string {
  if (ms === null) return "";
  if (ms > 4000) return "tel-tone-crit";
  if (ms > 2000) return "tel-tone-warn";
  return "tel-tone-ok";
}

function verdictBadgeLabel(verdict: IsolationVerdict): string {
  const map: Record<IsolationVerdict, string> = {
    HEALTHY: "OPERATIVO",
    AGENT_ISP: "TRAMO AGENTE / ISP",
    CARRIER_TRUNK: "CARRIER / TRONCAL",
    TRANSPORT_FIREWALL_NAT: "TRANSPORTE / NAT / FW",
    EDGE_INFRA: "EDGE / INFRAESTRUCTURA",
    MIXED: "DEGRADACIÓN MIXTA",
    INSUFFICIENT_DATA: "SIN MUESTRAS"
  };
  return map[verdict];
}

function isolationCardClass(severity: ServiceStatus): string {
  if (severity === "Crítico") return "tel-iso-crit";
  if (severity === "Degradado") return "tel-iso-warn";
  if (severity === "Operativo") return "tel-iso-ok";
  return "tel-iso-neutral";
}

function legSummaryCards(leg: LegMediaSummary) {
  return [
    { label: "MOS promedio", value: leg.mosAverage === null ? "—" : leg.mosAverage.toFixed(2), cls: mosToneClass(leg.mosAverage), sub: leg.mosP10 !== null ? `P10: ${leg.mosP10} · Mín: ${leg.mosMin}` : "Sin muestras" },
    { label: "Latencia prom.", value: leg.latencyAvgMs === null ? "—" : `${leg.latencyAvgMs} ms`, cls: latencyToneClass(leg.latencyAvgMs), sub: leg.latencyP95Ms !== null ? `P95: ${leg.latencyP95Ms} ms · Máx: ${leg.latencyMaxMs} ms` : "Sin muestras" },
    { label: "Pérdida RTP", value: leg.packetLossPercent === null ? "—" : `${leg.packetLossPercent}%`, cls: lossToneClass(leg.packetLossPercent), sub: `${leg.discardedPackets.toLocaleString()} desc. / ${(leg.receivedPackets + leg.discardedPackets).toLocaleString()} pkts` },
    { label: "Anomalías RTP", value: String(leg.zeroRtpSessions), cls: leg.zeroRtpSessions > 0 ? "tel-tone-crit" : "", sub: `0-RTP: ${leg.zeroRtpSessions} · Inv: ${leg.invalidPackets} · Underrun: ${leg.underrunPackets}` }
  ];
}
</script>

<template>
  <div class="section-title">
    <div><span class="eyebrow">SIP · EDGES · WEBRTC · AISLAMIENTO SIN FIREWALL</span><h2>Telefonía y red</h2></div>
    <div class="tel-window-controls" aria-label="Control de tiempo real y ventana VoIP">
      <span class="tel-live-pill">
        <span class="live-pulse"></span>
        EN VIVO · {{ formatTimeSeconds(diagnostics?.generatedAt ?? snapshot.generatedAt) }}
      </span>
      <span class="tel-window-label">Ventana RTP/SIP:</span>
      <button
        v-for="hrs in [1, 2, 6]"
        :key="hrs"
        type="button"
        class="tel-window-btn"
        :class="{ active: windowHours === hrs }"
        :disabled="loading"
        @click="emit('changeWindow', hrs)"
      >
        {{ hrs }} h
      </button>
      <button
        type="button"
        class="tel-refresh-btn"
        :disabled="loading"
        title="Actualizar telefonía en tiempo real ahora"
        @click="emit('refreshNow')"
      >
        <RefreshCw :size="14" :class="{ 'tel-spin': loading }" />
        <span>Actualizar</span>
      </button>
    </div>
  </div>

  <!-- Operational Traffic KPIs -->
  <div class="metrics-grid">
    <MetricCard
      label="Entrantes activas"
      :value="snapshot.summary.inboundRealTimeCalls ?? (snapshot.availability.realTimeCallsForbidden ? 'Sin permisos' : 'Sin datos')"
      :detail="snapshot.availability.analytics ? `${snapshot.summary.inboundCalls} en últimas 24 h` : (snapshot.availability.analyticsForbidden ? 'Sin permisos de Analytics 24 h' : 'Sin datos de Analytics 24 h')"
      :icon="PhoneIncoming"
      tone="green"
    />
    <MetricCard
      label="Salientes activas"
      :value="snapshot.summary.outboundRealTimeCalls ?? (snapshot.availability.realTimeCallsForbidden ? 'Sin permisos' : 'Sin datos')"
      :detail="snapshot.availability.analytics ? `${snapshot.summary.outboundCalls} en últimas 24 h` : (snapshot.availability.analyticsForbidden ? 'Sin permisos de Analytics 24 h' : 'Sin datos de Analytics 24 h')"
      :icon="PhoneOutgoing"
      tone="cyan"
    />
    <MetricCard
      label="En espera / EWT"
      :value="snapshot.availability.queueObservations ? snapshot.summary.waitingInteractions : (snapshot.availability.queueObservationsForbidden ? 'Sin permisos' : 'Sin datos')"
      :detail="snapshot.availability.queueObservations ? `Máx. ${formatWait(snapshot.summary.maxWaitSeconds)}` : (snapshot.availability.queueObservationsForbidden ? 'Sin permisos de observaciones de colas' : 'Sin datos de observaciones de colas')"
      :icon="Clock3"
      :tone="snapshot.availability.queueObservations && snapshot.summary.waitingInteractions > 0 ? 'amber' : 'green'"
    />
    <MetricCard
      label="Troncales externas"
      :value="snapshot.availability.trunks ? `${operationalExternalTrunks}/${externalTrunks.length}` : (snapshot.availability.trunksForbidden || snapshot.telephony.dataSource === 'Sin permisos' ? 'Sin permisos' : 'Sin datos')"
      :detail="snapshot.availability.queueObservations ? `${snapshot.summary.interactingCalls} interactuando` : (snapshot.availability.queueObservationsForbidden ? 'Sin permisos de observaciones de colas' : 'Sin datos de observaciones de colas')"
      :icon="Radio"
    />
  </div>

  <!-- Firewall-Free Isolation Verdict Banner -->
  <section v-if="error && !diagnostics" class="table-message table-error tel-margin-top" role="alert">
    <strong>No se pudo cargar la correlación VoIP/WebRTC:</strong> {{ error }}
  </section>

  <section
    v-else-if="diagnostics"
    class="tel-isolation-card"
    :class="isolationCardClass(diagnostics.isolation.severity)"
    role="region"
    aria-label="Diagnóstico de aislamiento de telefonía"
  >
    <div class="tel-iso-header">
      <div class="tel-iso-title-group">
        <ShieldCheck v-if="diagnostics.isolation.severity === 'Operativo'" :size="22" />
        <WifiOff v-else-if="diagnostics.isolation.verdict === 'TRANSPORT_FIREWALL_NAT' || diagnostics.isolation.verdict === 'EDGE_INFRA'" :size="22" />
        <ShieldAlert v-else :size="22" />
        <div>
          <div class="tel-iso-badges">
            <span class="tel-verdict-pill">{{ verdictBadgeLabel(diagnostics.isolation.verdict) }}</span>
            <span class="tel-conf-pill">Confianza {{ diagnostics.isolation.confidence }}</span>
            <span class="tel-sample-pill">
              Muestra: {{ diagnostics.sampledConversations }} llamadas ({{ diagnostics.windowHours }}h){{ diagnostics.truncated ? " · parcial" : "" }}
            </span>
          </div>
          <h3>{{ diagnostics.isolation.title }}</h3>
        </div>
      </div>
      <StatusBadge :status="diagnostics.isolation.severity" />
    </div>

    <p class="tel-iso-summary">{{ diagnostics.isolation.summary }}</p>

    <div class="tel-iso-columns">
      <div v-if="diagnostics.isolation.evidence.length" class="tel-iso-box">
        <strong>Evidencia correlacionada (sin visibilidad de firewall)</strong>
        <ul>
          <li v-for="(ev, idx) in diagnostics.isolation.evidence" :key="`ev-${idx}`">{{ ev }}</li>
        </ul>
      </div>
      <div v-if="diagnostics.isolation.recommendedActions.length" class="tel-iso-box">
        <strong>Acciones de aislamiento recomendadas</strong>
        <ul>
          <li v-for="(act, idx) in diagnostics.isolation.recommendedActions" :key="`act-${idx}`">{{ act }}</li>
        </ul>
      </div>
    </div>
  </section>

  <!-- Trunk saturation alert panel -->
  <div v-if="hasTrunkSaturationAlert" class="trunk-sat-panel" role="alert">
    <div class="trunk-sat-panel-title">
      <AlertTriangle :size="16" />
      <strong>Alertas de saturación de troncales</strong>
    </div>
    <div v-for="t in trunks100" :key="t.trunkId || t.name" class="trunk-sat-row sat-row-100">
      <span class="sat-badge sat-badge-100">CRÍTICA {{ t.saturationPercent }}%</span>
      <span class="sat-row-name">{{ t.trunkBaseName || t.name }}</span>
      <span class="sat-row-detail">{{ t.concurrentChannels ?? '?' }} / {{ t.maxConcurrentCalls ?? '?' }} canales — Saturación total. Llamadas serán rechazadas.</span>
    </div>
    <div v-for="t in trunks95" :key="t.trunkId || t.name" class="trunk-sat-row sat-row-95">
      <span class="sat-badge sat-badge-95">CRÍTICA {{ t.saturationPercent }}%</span>
      <span class="sat-row-name">{{ t.trunkBaseName || t.name }}</span>
      <span class="sat-row-detail">{{ t.concurrentChannels ?? '?' }} / {{ t.maxConcurrentCalls ?? '?' }} canales — Capacidad casi agotada.</span>
    </div>
    <div v-for="t in trunks90" :key="t.trunkId || t.name" class="trunk-sat-row sat-row-90">
      <span class="sat-badge sat-badge-90">ADVERTENCIA {{ t.saturationPercent }}%</span>
      <span class="sat-row-name">{{ t.trunkBaseName || t.name }}</span>
      <span class="sat-row-detail">{{ t.concurrentChannels ?? '?' }} / {{ t.maxConcurrentCalls ?? '?' }} canales — Monitorear de cerca.</span>
    </div>
  </div>

  <!-- Queue / agent saturation (non-trunk) -->
  <div v-if="callFlowSaturationReason" class="table-message table-error" role="alert">
    <AlertTriangle :size="15" style="vertical-align: text-bottom; margin-right: 6px;" />
    <strong>Alerta de saturación:</strong> {{ callFlowSaturationReason }}
  </div>

  <div
    v-if="snapshot.summary.realTimeCallsError"
    class="table-message"
    :class="snapshot.availability.realTimeSampleTruncated ? 'table-warning' : 'table-error'"
    role="status"
  >
    <strong>{{ snapshot.availability.realTimeSampleTruncated ? 'Conteo incompleto de llamadas activas:' : 'No se pudieron consultar las llamadas activas:' }}</strong>
    {{ snapshot.summary.realTimeCallsError }}
  </div>

  <!-- Real-Time & Window Trunk Traffic Distribution -->
  <article
    v-if="diagnostics && diagnostics.available && diagnostics.trunkTraffic.length"
    class="panel table-panel full-panel tel-trunk-traffic-panel"
  >
    <div class="panel-heading">
      <div>
        <span class="eyebrow">
          TIEMPO REAL ({{ diagnostics.activeVoiceTotal }} ACTIVAS AHORA) · ACUMULADO {{ diagnostics.windowHours }} H
        </span>
        <h3>Tráfico por Troncal SIP (En Vivo y Últimas {{ diagnostics.windowHours }} h)</h3>
      </div>
      <div class="tel-live-header-right">
        <span class="tel-live-summary-chip" :class="{ 'has-active': diagnostics.activeVoiceTotal > 0 }">
          <span v-if="diagnostics.activeVoiceTotal > 0" class="live-pulse"></span>
          {{ diagnostics.activeVoiceInbound }}↙ · {{ diagnostics.activeVoiceOutbound }}↗ ({{ diagnostics.activeVoiceTotal }} en curso)
        </span>
        <Radio :size="18" />
      </div>
    </div>
    <div class="data-table tel-trunk-traffic-table">
      <div class="table-head">
        <span>Troncal / Sitio / SBC</span>
        <span>Activas ahora (En vivo)</span>
        <span>Acumulado ({{ diagnostics.windowHours }} h)</span>
        <span>Calidad RTP en troncal</span>
        <span>Atribución y DNIS</span>
      </div>
      <div
        v-for="tt in diagnostics.trunkTraffic"
        :key="tt.trunkId"
        class="table-row"
        :class="{
          'tel-trunk-zero': tt.activeTotal === 0 && tt.totalCalls === 0,
          'tel-trunk-live-row': tt.activeTotal > 0
        }"
      >
        <div>
          <strong>{{ tt.trunkName }}</strong>
          <span class="trunk-state">
            {{ tt.siteName ? `Site: ${tt.siteName}` : "BYOC Cloud" }}
            {{ tt.sbcDisplay ? ` · SBC ${tt.sbcDisplay}` : "" }}
          </span>
        </div>
        <div class="tel-tt-live">
          <div class="tel-tt-live-row">
            <span class="tel-live-count-pill" :class="{ active: tt.activeTotal > 0 }">
              {{ tt.activeTotal }} {{ tt.activeTotal === 1 ? "activa" : "activas" }}
            </span>
            <span class="tel-tt-dir"><PhoneIncoming :size="13" /> {{ tt.activeInbound }}</span>
            <span class="tel-tt-dir"><PhoneOutgoing :size="13" /> {{ tt.activeOutbound }}</span>
          </div>
          <div v-if="tt.maxConcurrentCalls" class="tel-tt-cap">
            <div class="trunk-ch-bar-track">
              <span
                class="trunk-ch-bar-fill"
                :class="satBarClass(tt.activeSaturationPercent)"
                :style="{ width: `${Math.min(100, tt.activeSaturationPercent ?? 0)}%` }"
              />
            </div>
            <span class="monospace">{{ tt.activeTotal }}/{{ tt.maxConcurrentCalls }} ch ({{ tt.activeSaturationPercent ?? 0 }}%)</span>
          </div>
        </div>
        <div class="tel-tt-window">
          <div class="tel-tt-counts">
            <span class="tel-tt-dir"><PhoneIncoming :size="13" /> {{ tt.inboundCalls }}</span>
            <span class="tel-tt-dir"><PhoneOutgoing :size="13" /> {{ tt.outboundCalls }}</span>
            <strong>Total: {{ tt.totalCalls }}</strong>
          </div>
          <div class="tel-tt-share">
            <div class="trunk-ch-bar-track">
              <span
                class="trunk-ch-bar-fill bar-ok"
                :style="{ width: `${tt.sharePercent ?? 0}%` }"
              />
            </div>
            <span class="monospace">{{ tt.sharePercent !== null ? `${tt.sharePercent}%` : "0%" }}</span>
          </div>
        </div>
        <div class="tel-edge-metrics">
          <template v-if="tt.totalCalls > 0">
            MOS <strong :class="mosToneClass(tt.mosAvg)">{{ tt.mosAvg ?? "—" }}</strong> ·
            Loss <strong :class="lossToneClass(tt.packetLossPercent)">{{ tt.packetLossPercent ?? "—" }}%</strong> ·
            Cortes ≤10s <strong>{{ tt.shortDropsCount }}</strong>
          </template>
          <span v-else-if="tt.activeTotal > 0" class="tel-live-evaluating">En curso (RTP al cierre)</span>
          <span v-else class="cipher-empty">Sin llamadas en ventana</span>
        </div>
        <div>
          <div class="tel-trunk-tags">
            <span class="tel-method-badge" :class="methodBadgeClass(tt.attributionMethod)">
              {{ tt.attributionMethod }}
            </span>
          </div>
          <div v-if="tt.activeTopDnis.length" class="tel-dnis-list">
            <span v-for="d in tt.activeTopDnis" :key="`act-${d}`" class="tel-dnis-chip dnis-live">En vivo: {{ d }}</span>
          </div>
          <div v-if="tt.topDnis.length" class="tel-dnis-list">
            <span v-for="d in tt.topDnis" :key="`win-${d}`" class="tel-dnis-chip">{{ d }}</span>
          </div>
        </div>
      </div>
    </div>
  </article>

  <!-- RTP / WebRTC Leg Comparison + Signaling Health -->
  <div v-if="diagnostics && diagnostics.available" class="tel-media-grid">
    <article class="panel tel-leg-panel">
      <div class="panel-heading">
        <div>
          <span class="eyebrow">MEDIOS WEBRTC · ESTACIÓN</span>
          <h3>Tramo Agente</h3>
        </div>
        <StatusBadge :status="diagnostics.agentLeg.status" />
      </div>
      <div class="tel-leg-kpis">
        <div v-for="card in legSummaryCards(diagnostics.agentLeg)" :key="card.label" class="tel-leg-kpi">
          <span>{{ card.label }}</span>
          <strong :class="card.cls">{{ card.value }}</strong>
          <small>{{ card.sub }}</small>
        </div>
      </div>
      <div class="tel-thresholds-note">
        <span>Umbrales: MOS ≥ 4.0 · Latencia ≤ 150 ms · Pérdida ≤ 1% ({{ diagnostics.agentLeg.sampleSessions }} sesiones)</span>
      </div>
    </article>

    <article class="panel tel-leg-panel">
      <div class="panel-heading">
        <div>
          <span class="eyebrow">MEDIOS SIP · CARRIER / SBC</span>
          <h3>Tramo Externo / Troncal</h3>
        </div>
        <StatusBadge :status="diagnostics.externalLeg.status" />
      </div>
      <div class="tel-leg-kpis">
        <div v-for="card in legSummaryCards(diagnostics.externalLeg)" :key="card.label" class="tel-leg-kpi">
          <span>{{ card.label }}</span>
          <strong :class="card.cls">{{ card.value }}</strong>
          <small>{{ card.sub }}</small>
        </div>
      </div>
      <div class="tel-thresholds-note">
        <AudioLines :size="13" />
        <span>Nota: Genesys Analytics no expone Jitter agregado; usa Diagnóstico SIP/PCAP por llamada para jitter detallado.</span>
      </div>
    </article>

    <article class="panel tel-leg-panel">
      <div class="panel-heading">
        <div>
          <span class="eyebrow">SEÑALIZACIÓN Y TRANSPORTE</span>
          <h3>PDD, Cortes y Desconexiones</h3>
        </div>
        <Network :size="18" />
      </div>
      <div class="tel-leg-kpis">
        <div class="tel-leg-kpi">
          <span>Setup SIP / Edge (PDD)</span>
          <strong :class="pddToneClass(diagnostics.signaling.pddP95Ms ?? diagnostics.signaling.pddAvgMs)">
            {{ diagnostics.signaling.pddAvgMs === null ? "—" : `${diagnostics.signaling.pddAvgMs} ms` }}
          </strong>
          <small>
            {{ diagnostics.signaling.pddP95Ms !== null ? `P95: ${diagnostics.signaling.pddP95Ms} ms (${diagnostics.signaling.pddSamples} muestras)` : "Sin muestras setup" }}
          </small>
        </div>
        <div class="tel-leg-kpi">
          <span>Transport Failure</span>
          <strong :class="(diagnostics.signaling.transportFailurePercent ?? 0) >= 3 || diagnostics.signaling.transportFailureCount >= 3 ? 'tel-tone-crit' : diagnostics.signaling.transportFailureCount > 0 ? 'tel-tone-warn' : 'tel-tone-ok'">
            {{ diagnostics.signaling.transportFailureCount }}
          </strong>
          <small>{{ diagnostics.signaling.transportFailurePercent ?? 0 }}% de desconexiones</small>
        </div>
        <div class="tel-leg-kpi">
          <span>Cortes tempranos (≤10 s)</span>
          <strong :class="(diagnostics.signaling.shortDropsPercent ?? 0) >= 15 ? 'tel-tone-warn' : ''">
            {{ diagnostics.signaling.shortDropsCount }}
          </strong>
          <small>{{ diagnostics.signaling.shortDropsPercent ?? 0 }}% de {{ diagnostics.signaling.connectedCalls }} conectadas</small>
        </div>
        <div class="tel-leg-kpi">
          <span>Llamadas sin RTP (0 pkts)</span>
          <strong :class="diagnostics.signaling.zeroRtpCallsCount >= 3 ? 'tel-tone-crit' : diagnostics.signaling.zeroRtpCallsCount > 0 ? 'tel-tone-warn' : 'tel-tone-ok'">
            {{ diagnostics.signaling.zeroRtpCallsCount }}
          </strong>
          <small>Posible bloqueo UDP / NAT unidireccional</small>
        </div>
      </div>
      <div v-if="diagnostics.signaling.disconnectBreakdown.length" class="tel-chip-strip">
        <span class="tel-strip-label">Desconexiones:</span>
        <span
          v-for="d in diagnostics.signaling.disconnectBreakdown"
          :key="d.type"
          class="tel-mini-chip"
          :class="{ 'chip-crit': d.type === 'transportFailure' || d.type === 'error' }"
        >
          {{ d.type }}: {{ d.count }} ({{ d.percent }}%)
        </span>
      </div>
      <div v-if="diagnostics.signaling.errorCodes.length" class="tel-chip-strip">
        <span class="tel-strip-label">Códigos SIP / Error:</span>
        <span v-for="ec in diagnostics.signaling.errorCodes" :key="ec.code" class="tel-mini-chip chip-crit">
          {{ ec.code }} ×{{ ec.count }}
        </span>
      </div>
    </article>
  </div>

  <!-- Trunks & Edges Grid -->
  <div class="content-grid">
    <article class="panel table-panel">
      <div class="panel-heading"><div><span class="eyebrow">CONECTIVIDAD</span><h3>Troncales SIP externas</h3></div><Radio :size="18" /></div>
      <div v-if="!snapshot.availability.trunks" class="table-message">
        {{ snapshot.telephony.dataSource === "Sin permisos" ? "Sin permisos OAuth para consultar troncales externas." : "No se pudieron consultar las troncales." }}
      </div>
      <div v-else-if="!externalTrunks.length" class="table-message">
        {{ snapshot.telephony.dataSource === "Sin permisos" ? "Sin permisos OAuth para consultar troncales externas." : "No hay troncales externas registradas." }}
      </div>
      <div v-else-if="hasPerTrunkMetrics" class="data-table ext-trunk-table">
        <div class="table-head"><span>Troncal y red</span><span>Entrantes</span><span>Salientes</span><span>Activas</span><span>Canales</span><span>Uso</span><span>Estado</span></div>
        <div
          v-for="trunk in externalTrunks"
          :key="trunk.trunkId || trunk.name"
          class="table-row"
          :class="{
            'trunk-saturated': trunk.saturationPercent != null && trunk.saturationPercent >= 95,
            'trunk-warning': trunk.saturationPercent != null && trunk.saturationPercent >= 90 && trunk.saturationPercent < 95
          }"
        >
          <div>
            <strong>{{ trunk.trunkBaseName || trunk.name }}</strong>
            <span class="trunk-state">
              {{ trunk.connected === true ? "Conectado" : trunk.connected === false ? "Desconectado" : "BYOC Cloud" }}
              {{ trunk.transport ? ` · ${trunk.transport}` : "" }}
              {{ trunk.sipServers?.length ? ` · SBC ${trunk.sipServers[0]}` : "" }}
              {{ trunk.maxConcurrentCalls ? ` · Máx ${trunk.maxConcurrentCalls}` : "" }}
            </span>
            <div v-if="(trunk.qosMismatchCount ?? 0) > 0 || (trunk.preferredCodecs?.length ?? 0) > 0" class="tel-trunk-tags">
              <span v-if="(trunk.qosMismatchCount ?? 0) > 0" class="tel-qos-pill">
                QoS mismatch: {{ trunk.qosMismatchCount }}
              </span>
              <span v-if="trunk.preferredCodecs?.length" class="tel-codec-tag">
                Códecs: {{ trunk.preferredCodecs.map((c) => c.replace(/^audio\//, "")).join(", ") }}
              </span>
            </div>
          </div>
          <span class="trunk-metric">
            <PhoneIncoming :size="13" />
            {{ trunk.inboundCalls != null ? trunk.inboundCalls : "—" }}
          </span>
          <span class="trunk-metric">
            <PhoneOutgoing :size="13" />
            {{ trunk.outboundCalls != null ? trunk.outboundCalls : "—" }}
          </span>
          <span class="trunk-metric">
            <strong>{{
              trunk.inboundCalls != null && trunk.outboundCalls != null
                ? trunk.inboundCalls + trunk.outboundCalls
                : "—"
            }}</strong>
          </span>
          <span class="trunk-ch-bar-cell">
            <span v-if="trunk.maxConcurrentCalls" class="trunk-ch-bar-wrap">
              <span class="trunk-ch-bar-track">
                <span
                  class="trunk-ch-bar-fill"
                  :class="satBarClass(trunk.saturationPercent)"
                  :style="{ width: satBarWidth(trunk) }"
                />
              </span>
              <span class="trunk-ch-label">{{ trunk.concurrentChannels ?? 0 }}/{{ trunk.maxConcurrentCalls }} ch</span>
            </span>
            <span v-else class="trunk-ch-nolimit">{{ trunk.concurrentChannels ?? 0 }} activas · Sin límite</span>
          </span>
          <span>
            <span
              v-if="trunk.saturationPercent != null"
              class="saturation-chip"
              :class="{
                'sat-critical': trunk.saturationPercent >= 95,
                'sat-warning': trunk.saturationPercent >= 80 && trunk.saturationPercent < 95,
                'sat-ok': trunk.saturationPercent < 80
              }"
            >{{ trunk.saturationPercent }}%</span>
            <span v-else class="cipher-empty">Sin límite</span>
          </span>
          <StatusBadge :status="trunk.status" />
        </div>
        <div class="table-row trunk-total-row">
          <strong>Total</strong>
          <span class="trunk-metric"><PhoneIncoming :size="13" /> {{ totalInbound }}</span>
          <span class="trunk-metric"><PhoneOutgoing :size="13" /> {{ totalOutbound }}</span>
          <span class="trunk-metric"><strong>{{ totalInbound + totalOutbound }}</strong></span>
          <span />
          <span />
          <span />
        </div>
      </div>
      <div v-else class="data-table byoc-trunk-table">
        <div class="table-head"><span>Troncal</span><span>Activas ahora</span><span>SBC / Proxy</span><span>Transporte</span><span>Límite / Códecs</span><span>Estado</span></div>
        <div v-for="trunk in externalTrunks" :key="trunk.trunkId || trunk.name" class="table-row">
          <div>
            <strong>{{ trunk.trunkBaseName || trunk.name }}</strong>
            <span class="trunk-state">{{ trunk.terminationFqdn ?? "BYOC Cloud" }}</span>
          </div>
          <div class="tel-byoc-live-cell">
            <template v-if="trunk.trunkId && liveTrunkById.get(trunk.trunkId)">
              <span class="tel-live-count-pill" :class="{ active: (liveTrunkById.get(trunk.trunkId)?.activeTotal ?? 0) > 0 }">
                {{ liveTrunkById.get(trunk.trunkId)?.activeTotal ?? 0 }}
              </span>
              <span class="trunk-state">
                {{ liveTrunkById.get(trunk.trunkId)?.activeInbound ?? 0 }}↙ / {{ liveTrunkById.get(trunk.trunkId)?.activeOutbound ?? 0 }}↗
              </span>
            </template>
            <span v-else class="cipher-empty">—</span>
          </div>
          <span class="monospace">{{ trunk.sipServers?.length ? trunk.sipServers.join(", ") : "—" }}</span>
          <span><span v-if="trunk.transport" class="cipher-chip">{{ trunk.transport }}</span><span v-else class="cipher-empty">—</span></span>
          <div class="cipher-list">
            <span class="monospace">{{ trunk.maxCallRate ?? (trunk.maxConcurrentCalls ? `${trunk.maxConcurrentCalls} ch` : "Sin límite") }}</span>
            <span v-for="codec in (trunk.preferredCodecs ?? [])" :key="codec" class="cipher-chip">{{ codec.replace(/^audio\//, "") }}</span>
            <span v-if="(trunk.qosMismatchCount ?? 0) > 0" class="tel-qos-pill">QoS: {{ trunk.qosMismatchCount }}</span>
          </div>
          <StatusBadge :status="trunk.status" />
        </div>
        <div class="table-message">
          Organización BYOC Cloud sin Edges dedicados: el conteo en vivo por troncal ({{ snapshot.summary.inboundRealTimeCalls ?? "—" }} entr. / {{ snapshot.summary.outboundRealTimeCalls ?? "—" }} sal.) se calcula vía Traza SIP, Plan de Numeración y Rutas Salientes.
        </div>
      </div>
    </article>

    <article class="panel table-panel">
      <div class="panel-heading"><div><span class="eyebrow">INFRAESTRUCTURA</span><h3>Edges, Sites y Salud RTP</h3></div><Server :size="18" /></div>
      <div v-if="!snapshot.availability.edges" class="table-message">
        {{ snapshot.telephony.dataSource === "Sin permisos" ? "Sin permisos OAuth para consultar Edges." : "No se pudieron consultar los Edges." }}
      </div>
      <div v-else-if="!snapshot.telephony.edges.length" class="table-message">
        {{ snapshot.telephony.dataSource === "Sin permisos" ? "Sin permisos OAuth para consultar Edges." : "No hay Edges o Sites registrados." }}
      </div>
      <div v-else class="data-table tel-edges-table">
        <div class="table-head"><span>Edge / Site</span><span>Ubicación</span><span>En vivo y Medios RTP</span><span>Estado</span></div>
        <div v-for="(edge, index) in snapshot.telephony.edges" :key="`${edge.id ?? edge.name}-${index}`" class="table-row">
          <div>
            <strong>{{ edge.name }}</strong>
            <span class="trunk-state">
              {{ edge.architecture ?? "Edge" }}
              {{ edge.onlineStatus ? ` · ${edge.onlineStatus}` : "" }}
              {{ edge.statusCode ? ` (${edge.statusCode})` : "" }}
            </span>
          </div>
          <span><Globe :size="13" style="vertical-align: text-bottom; margin-right: 4px;" />{{ edge.region }}</span>
          <div>
            <template v-if="edgeHealthByName.get(edge.name) || (edge.id && edgeHealthByName.get(edge.id))">
              <div class="tel-edge-metrics">
                <span
                  v-if="((edgeHealthByName.get(edge.name) ?? edgeHealthByName.get(edge.id!))?.activeSessions ?? 0) > 0"
                  class="tel-live-count-pill active"
                  style="margin-right: 6px;"
                >
                  {{ (edgeHealthByName.get(edge.name) ?? edgeHealthByName.get(edge.id!))?.activeSessions }} activas
                </span>
                <strong>{{ (edgeHealthByName.get(edge.name) ?? edgeHealthByName.get(edge.id!))?.sessions }} llam.</strong> ·
                MOS <strong>{{ (edgeHealthByName.get(edge.name) ?? edgeHealthByName.get(edge.id!))?.mosAvg ?? "—" }}</strong> ·
                Loss <strong>{{ (edgeHealthByName.get(edge.name) ?? edgeHealthByName.get(edge.id!))?.packetLossPercent ?? "—" }}%</strong>
                <template v-if="edge.architecture !== 'BYOC Cloud Site'">
                  · TF <strong>{{ (edgeHealthByName.get(edge.name) ?? edgeHealthByName.get(edge.id!))?.transportFailures ?? 0 }}</strong>
                </template>
              </div>
            </template>
            <span v-else class="cipher-empty">
              {{ edge.architecture === "BYOC Cloud Site" ? "Cloud Media · Sin llamadas activas en este Site" : "Sin tráfico reciente en Edge" }}
            </span>
          </div>
          <StatusBadge :status="edge.status" />
        </div>
      </div>
    </article>
  </div>

  <!-- Agent Correlation & Recent Anomaly Calls -->
  <div v-if="diagnostics && diagnostics.available && (diagnostics.affectedAgents.length || diagnostics.incidentSamples.length)" class="content-grid tel-corr-grid">
    <article class="panel table-panel">
      <div class="panel-heading">
        <div><span class="eyebrow">AISLAMIENTO DE PUESTO / ISP</span><h3>Agentes con degradación WebRTC / RTP</h3></div>
        <UserCheck :size="18" />
      </div>
      <div v-if="!diagnostics.affectedAgents.length" class="table-message">
        Ningún agente presentó sesiones degradadas en la ventana de {{ diagnostics.windowHours }} h.
      </div>
      <div v-else class="data-table tel-agents-table">
        <div class="table-head"><span>Agente</span><span>Degradadas</span><span>MOS / Pérdida</span><span>TF</span><span>Trazas</span></div>
        <div v-for="ag in diagnostics.affectedAgents" :key="ag.userId" class="table-row">
          <div>
            <strong>{{ ag.name }}</strong>
            <span class="trunk-state monospace">{{ ag.userId }}</span>
          </div>
          <strong>{{ ag.degradedSessions }}/{{ ag.sessions }}</strong>
          <span>
            <strong :class="mosToneClass(ag.mosAvg)">{{ ag.mosAvg ?? "—" }}</strong>
            · {{ ag.packetLossPercent ?? "—" }}% · {{ ag.latencyMaxMs ?? "—" }}ms
          </span>
          <strong :class="ag.transportFailures > 0 ? 'tel-tone-crit' : ''">{{ ag.transportFailures }}</strong>
          <button
            v-if="ag.sampleConversationId"
            type="button"
            class="tel-inspect-btn"
            @click="emit('inspectConversation', ag.sampleConversationId)"
          >
            <Search :size="13" /> SIP/PCAP
          </button>
          <span v-else class="cipher-empty">—</span>
        </div>
      </div>
    </article>

    <article class="panel table-panel">
      <div class="panel-heading">
        <div><span class="eyebrow">LLAMADAS DE MUESTRA ANÓMALAS</span><h3>Eventos RTP / Transporte recientes</h3></div>
        <Activity :size="18" />
      </div>
      <div v-if="!diagnostics.incidentSamples.length" class="table-message">
        Sin eventos anómalos detectados en la muestra actual.
      </div>
      <div v-else class="data-table tel-incidents-table">
        <div class="table-head"><span>Hora / Tramo</span><span>Motivo detectado</span><span>Medios / Info</span><span>Diagnóstico</span></div>
        <div v-for="(inc, idx) in diagnostics.incidentSamples" :key="`${inc.conversationId}-${inc.leg}-${idx}`" class="table-row">
          <div>
            <strong>{{ inc.time ? formatTimeSeconds(inc.time) : "—" }}</strong>
            <span class="trunk-state">{{ inc.leg === "agent" ? "Agente WebRTC" : inc.leg === "external" ? "Carrier/Externo" : "Mixto" }} · {{ inc.direction ?? "" }}</span>
          </div>
          <div>
            <span class="tel-inc-badge" :class="inc.severity === 'Crítica' ? 'inc-crit' : 'inc-warn'">{{ inc.reason }}</span>
            <span v-if="inc.agentName || inc.edgeName" class="trunk-state">{{ [inc.agentName, inc.edgeName].filter(Boolean).join(" · ") }}</span>
          </div>
          <span class="monospace">
            {{ inc.mos !== null ? `MOS ${inc.mos}` : "" }}
            {{ inc.latencyMs !== null ? ` · ${inc.latencyMs}ms` : "" }}
            {{ inc.packetLossPercent !== null ? ` · ${inc.packetLossPercent}%` : "" }}
            {{ inc.errorCode ? ` · ${inc.errorCode}` : "" }}
          </span>
          <button type="button" class="tel-inspect-btn" @click="emit('inspectConversation', inc.conversationId)">
            <Search :size="13" /> Inspeccionar
          </button>
        </div>
      </div>
    </article>
  </div>

  <!-- Prioritized SRTP Cipher Suites -->
  <article class="panel table-panel full-panel srtp-panel">
    <div class="panel-heading srtp-heading">
      <div><span class="eyebrow">SECURITY · SRTP</span><h3>Prioritized SRTP cipher suites (Troncales externas)</h3></div>
      <label class="srtp-search">
        <span>Buscar trunk</span>
        <input v-model="srtpSearch" type="search" placeholder="Nombre de trunk o trunk base" />
      </label>
    </div>
    <div v-if="filteredSrtpTrunks.length === 0" class="table-message">
      {{ snapshot.telephony.dataSource === "Sin permisos" ? "Sin permisos OAuth para consultar troncales." : "No hay troncales externas que coincidan con la búsqueda." }}
    </div>
    <div v-else class="data-table srtp-table">
      <div class="table-head"><span>Trunk</span><span>Tipo</span><span>Trunk Base</span><span>Cipher suites priorizados</span><span>Origen</span></div>
      <div v-for="trunk in filteredSrtpTrunks" :key="trunk.trunkId ?? trunk.name" class="table-row srtp-row">
        <div>
          <strong>{{ trunk.name }}</strong>
          <span class="trunk-state">{{ trunk.connected ? "Conectado" : trunk.connected === false ? "Desconectado" : "BYOC Cloud" }}</span>
        </div>
        <span>{{ trunk.trunkType ?? "Sin tipo" }}</span>
        <span>{{ trunk.trunkBaseName ?? "No definida" }}</span>
        <div class="cipher-list">
          <span v-for="suite in (trunk.prioritizedSrtpCipherSuites ?? [])" :key="suite" class="cipher-chip">{{ suite }}</span>
          <span v-if="!(trunk.prioritizedSrtpCipherSuites?.length)" class="cipher-empty">No definido</span>
        </div>
        <div>
          <span class="source-chip">{{ trunk.source }}</span>
          <span v-if="trunk.inherited" class="inherited-chip">Heredado de Trunk Base</span>
        </div>
      </div>
    </div>
  </article>
</template>
