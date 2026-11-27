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

const saturatedTrunks = computed(() =>
  externalTrunks.value.filter(
    (trunk) => trunk.saturationPercent !== null && trunk.saturationPercent !== undefined && trunk.saturationPercent >= 80
  )
);

const callFlowSaturationReason = computed(() => {
  const { waitingInteractions, maxWaitSeconds, agents } = props.snapshot.summary;
  if (saturatedTrunks.value.length > 0) {
    const maxSat = Math.max(...saturatedTrunks.value.map((t) => t.saturationPercent ?? 0));
    return `Saturación en troncal externa (${maxSat}% de capacidad simultánea).`;
  }
  if (waitingInteractions > 0 && agents.available === 0) {
    return `Saturación en flujo de llamadas: ${waitingInteractions} en espera sin agentes disponibles.`;
  }
  if (waitingInteractions >= 10 || maxWaitSeconds >= 120) {
    return `Saturación en colas: ${waitingInteractions} llamadas en espera (máx. ${formatWait(maxWaitSeconds)}).`;
  }
  return "";
});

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
      :value="snapshot.summary.inboundRealTimeCalls ?? 'Sin datos'"
      :detail="`${snapshot.summary.inboundCalls} en últimas 24 h`"
      :icon="PhoneIncoming"
      tone="green"
    />
    <MetricCard
      label="Salientes activas"
      :value="snapshot.summary.outboundRealTimeCalls ?? 'Sin datos'"
      :detail="`${snapshot.summary.outboundCalls} en últimas 24 h`"
      :icon="PhoneOutgoing"
      tone="cyan"
    />
    <MetricCard
      label="En espera / EWT"
      :value="snapshot.summary.waitingInteractions"
      :detail="`Máx. ${formatWait(snapshot.summary.maxWaitSeconds)}`"
      :icon="Clock3"
      :tone="snapshot.summary.waitingInteractions > 0 ? 'amber' : 'green'"
    />
    <MetricCard
      label="Troncales externas"
      :value="`${operationalExternalTrunks}/${externalTrunks.length}`"
      :detail="`${snapshot.summary.interactingCalls} interactuando`"
      :icon="Radio"
    />
  </div>
  <div v-if="callFlowSaturationReason" class="table-message table-error" role="alert">
    <AlertTriangle :size="15" style="vertical-align: text-bottom; margin-right: 6px;" />
    <strong>Alerta de saturación:</strong> {{ callFlowSaturationReason }}
  </div>
  <div v-if="snapshot.summary.realTimeCallsError" class="table-message table-error" role="status">
    No se pudieron consultar las llamadas activas: {{ snapshot.summary.realTimeCallsError }}
  </div>
  <div class="content-grid">
    <article class="panel table-panel">
      <div class="panel-heading"><div><span class="eyebrow">CONECTIVIDAD</span><h3>Troncales SIP externas</h3></div><Radio :size="18" /></div>
      <div v-if="!externalTrunks.length" class="table-message">
        {{ snapshot.telephony.dataSource === "Sin permisos" ? "Sin permisos OAuth para consultar troncales externas." : "No hay troncales externas registradas." }}
      </div>
      <div v-else-if="hasPerTrunkMetrics" class="data-table ext-trunk-table">
        <div class="table-head"><span>Troncal</span><span>Entrantes</span><span>Salientes</span><span>Total activas</span><span>Uso</span><span>Estado</span></div>
        <div
          v-for="trunk in externalTrunks"
          :key="trunk.trunkId || trunk.name"
          class="table-row"
          :class="{
            'trunk-saturated': trunk.saturationPercent != null && trunk.saturationPercent >= 95,
            'trunk-warning': trunk.saturationPercent != null && trunk.saturationPercent >= 80 && trunk.saturationPercent < 95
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
      <div v-if="!snapshot.telephony.edges.length" class="table-message">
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
