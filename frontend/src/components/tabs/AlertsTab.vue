<script setup lang="ts">
import { computed } from "vue";
import { AlertTriangle, Check, Clock3, ShieldCheck } from "@lucide/vue";
import type { MonitoringSnapshot } from "../../types";
import { formatTimeShort } from "../../utils/formatters";

const props = defineProps<{
  snapshot: MonitoringSnapshot;
  activeAlerts: MonitoringSnapshot["alerts"];
}>();

const emit = defineEmits<{
  acknowledge: [id: string];
}>();

const activeAlertIds = computed(() => new Set(props.activeAlerts.map((alert) => alert.id)));
</script>

<template>
  <div class="section-title">
    <div><span class="eyebrow">EVENTOS RECIENTES</span><h2>Alertas e incidentes</h2></div>
    <span class="count-pill">{{ activeAlerts.length }} activas</span>
  </div>
  <article class="panel table-panel full-panel">
    <div class="panel-heading"><div><span class="eyebrow">AUDITORÍA · 24H</span><h3>Cambios recientes</h3></div><Clock3 :size="18" /></div>
    <div v-if="!snapshot.availability.recentChanges" class="table-message table-error">
      {{ snapshot.recentChangesError ?? "No se pudo consultar la auditoría de Genesys Cloud." }}
    </div>
    <div v-else-if="!snapshot.recentChanges.length" class="table-message">
      No hay cambios críticos registrados en las últimas 24 horas.
    </div>
    <div v-else class="data-table">
      <div class="table-head"><span>Categoría</span><span>Hora</span><span>Acción</span><span>Detalle</span></div>
      <div v-for="change in snapshot.recentChanges" :key="change.id" class="table-row">
        <strong>{{ change.category }}</strong>
        <span class="monospace">{{ change.time ? formatTimeShort(change.time) : "Sin datos" }}</span>
        <span>{{ change.action }}</span>
        <span>{{ change.detail }}</span>
      </div>
    </div>
  </article>
  <article class="panel table-panel full-panel alerts-panel">
    <div v-if="snapshot.alerts.length === 0" class="no-alerts">
      <ShieldCheck :size="24" />
      <strong>Sin alertas recientes</strong>
      <span>No hay eventos pendientes para esta organización.</span>
    </div>
    <div v-else class="data-table alerts-table">
      <div class="table-head"><span>Severidad</span><span>Hora</span><span>Componente</span><span>Detalle</span><span>Acción</span></div>
      <div
        v-for="alert in snapshot.alerts"
        :key="alert.id"
        class="table-row alert-row"
        :class="{ acknowledged: !activeAlertIds.has(alert.id) }"
      >
        <span class="severity" :class="`severity-${alert.severity.toLocaleLowerCase()}`"><i></i>{{ alert.severity }}</span>
        <span class="monospace">{{ formatTimeShort(alert.time) }}</span>
        <strong>{{ alert.component }}</strong>
        <span class="alert-message">{{ alert.message }}</span>
        <button v-if="activeAlertIds.has(alert.id)" class="ack-button" @click="emit('acknowledge', alert.id)">
          <Check :size="14" /> Revisar
        </button>
        <span v-else class="reviewed"><Check :size="14" /> Revisada</span>
      </div>
    </div>
  </article>
  <p class="disclaimer"><AlertTriangle :size="14" /> Datos obtenidos de Genesys Cloud según permisos disponibles del OAuth.</p>
</template>
