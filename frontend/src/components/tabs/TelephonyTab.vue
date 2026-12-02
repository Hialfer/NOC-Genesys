<script setup lang="ts">
import { computed, ref } from "vue";
import { Activity, AlertTriangle, Clock3, Headphones, PhoneIncoming, PhoneOutgoing, Radio, Server } from "@lucide/vue";
import type { MonitoringSnapshot } from "../../types";
import { formatWait } from "../../utils/formatters";
import MetricCard from "../MetricCard.vue";
import StatusBadge from "../StatusBadge.vue";

const props = defineProps<{
  snapshot: MonitoringSnapshot;
}>();

const srtpSearch = ref("");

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
  if (pct >= 95)  return "bar-95";
  if (pct >= 90)  return "bar-90";
  if (pct >= 80)  return "bar-80";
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
</script>

<template>
  <div class="section-title"><div><span class="eyebrow">SIP · EDGES · WEBRTC</span><h2>Telefonía y red</h2></div></div>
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
  <!-- Trunk saturation alert panel -->
  <div v-if="hasTrunkSaturationAlert" class="trunk-sat-panel" role="alert">
    <div class="trunk-sat-panel-title">
      <AlertTriangle :size="16" />
      <strong>Alertas de saturación de troncales</strong>
    </div>
    <!-- 100% — total saturation -->
    <div v-for="t in trunks100" :key="t.trunkId || t.name" class="trunk-sat-row sat-row-100">
      <span class="sat-badge sat-badge-100">CRÍTICA 100%</span>
      <span class="sat-row-name">{{ t.trunkBaseName || t.name }}</span>
      <span class="sat-row-detail">{{ t.concurrentChannels ?? '?' }} / {{ t.maxConcurrentCalls ?? '?' }} canales — Saturación total. Llamadas serán rechazadas.</span>
    </div>
    <!-- 95–99% -->
    <div v-for="t in trunks95" :key="t.trunkId || t.name" class="trunk-sat-row sat-row-95">
      <span class="sat-badge sat-badge-95">CRÍTICA {{ t.saturationPercent }}%</span>
      <span class="sat-row-name">{{ t.trunkBaseName || t.name }}</span>
      <span class="sat-row-detail">{{ t.concurrentChannels ?? '?' }} / {{ t.maxConcurrentCalls ?? '?' }} canales — Capacidad casi agotada.</span>
    </div>
    <!-- 90–94% -->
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
        <div class="table-head"><span>Troncal</span><span>Entrantes</span><span>Salientes</span><span>Total activas</span><span>Canales</span><span>Uso</span><span>Estado</span></div>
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
              {{ trunk.trunkBaseName && trunk.name !== trunk.trunkBaseName ? ` · ${trunk.name}` : "" }}
              {{ trunk.maxConcurrentCalls ? ` · Máx ${trunk.maxConcurrentCalls}` : "" }}
            </span>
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
          <!-- Channel utilization bar -->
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
        <div class="table-head"><span>Troncal</span><span>SBC / Proxy</span><span>Transporte</span><span>Límite tasa</span><span>Códecs</span><span>Estado</span></div>
        <div v-for="trunk in externalTrunks" :key="trunk.trunkId || trunk.name" class="table-row">
          <div>
            <strong>{{ trunk.trunkBaseName || trunk.name }}</strong>
            <span class="trunk-state">{{ trunk.terminationFqdn ?? "BYOC Cloud" }}</span>
          </div>
          <span class="monospace">{{ trunk.sipServers?.length ? trunk.sipServers.join(", ") : "—" }}</span>
          <span><span v-if="trunk.transport" class="cipher-chip">{{ trunk.transport }}</span><span v-else class="cipher-empty">—</span></span>
          <span class="monospace">{{ trunk.maxCallRate ?? (trunk.maxConcurrentCalls ? `${trunk.maxConcurrentCalls} ch` : "Sin límite") }}</span>
          <div class="cipher-list">
            <span v-for="codec in (trunk.preferredCodecs ?? [])" :key="codec" class="cipher-chip">{{ codec.replace(/^audio\//, "") }}</span>
            <span v-if="!(trunk.preferredCodecs?.length)" class="cipher-empty">—</span>
          </div>
          <StatusBadge :status="trunk.status" />
        </div>
        <div class="table-message">
          Organización BYOC Cloud sin instancias Edge dedicadas: el total de llamadas activas ({{ snapshot.summary.inboundRealTimeCalls ?? "—" }} entrantes / {{ snapshot.summary.outboundRealTimeCalls ?? "—" }} salientes) se muestra en las tarjetas superiores.
        </div>
      </div>
    </article>
    <article class="panel table-panel">
      <div class="panel-heading"><div><span class="eyebrow">INFRAESTRUCTURA</span><h3>Edges y Sites</h3></div><Server :size="18" /></div>
      <div v-if="!snapshot.availability.edges" class="table-message">
        {{ snapshot.telephony.dataSource === "Sin permisos" ? "Sin permisos OAuth para consultar Edges." : "No se pudieron consultar los Edges." }}
      </div>
      <div v-else-if="!snapshot.telephony.edges.length" class="table-message">
        {{ snapshot.telephony.dataSource === "Sin permisos" ? "Sin permisos OAuth para consultar Edges." : "No hay Edges o Sites registrados." }}
      </div>
      <div v-else class="data-table">
        <div class="table-head"><span>Edge / Site</span><span>Ubicación</span><span>Estado</span></div>
        <div v-for="(edge, index) in snapshot.telephony.edges" :key="`${edge.name}-${index}`" class="table-row">
          <span>{{ edge.name }}</span>
          <span>{{ edge.region }}</span>
          <StatusBadge :status="edge.status" />
        </div>
      </div>
    </article>
  </div>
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
