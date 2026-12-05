<script setup lang="ts">
import { computed } from "vue";
import { AlertTriangle, Check, ClipboardList, ShieldAlert, ShieldCheck } from "@lucide/vue";
import type { MonitoringSnapshot } from "../../types";
import { formatTimeShort } from "../../utils/formatters";

const props = defineProps<{
  snapshot: MonitoringSnapshot;
  activeAlerts: MonitoringSnapshot["alerts"];
}>();

const emit = defineEmits<{
  acknowledge: [id: string];
  openAudit: [];
}>();

const activeAlertIds = computed(() => new Set(props.activeAlerts.map((alert) => alert.id)));
const criticalOAuthCount = computed(() =>
  props.snapshot.recentChanges.filter((item) => item.securityFlag === "Crítica").length
);

function isSecurityAuditAlert(alertId: string): boolean {
  return alertId.endsWith("-oauth-security-audit") || alertId.endsWith("-security-audit-warn");
}
</script>

<template>
  <div class="section-title">
    <div><span class="eyebrow">EVENTOS RECIENTES</span><h2>Alertas e incidentes</h2></div>
    <div class="alerts-title-actions">
      <button type="button" class="audit-link-btn" @click="emit('openAudit')">
        <ClipboardList :size="15" />
        Ir a Auditoría
      </button>
      <span class="count-pill">{{ activeAlerts.length }} activas</span>
    </div>
  </div>
  <div v-if="criticalOAuthCount > 0" class="audit-security-banner audit-sec-crit" role="alert">
    <div class="audit-sec-left">
      <ShieldAlert :size="20" class="audit-sec-icon" />
      <div class="audit-sec-title-row">
        <span class="audit-sec-badge badge-crit">POSIBLE HACKEO · OAUTH</span>
        <strong>Se detectaron {{ criticalOAuthCount }} cambio(s) crítico(s) de OAuth o privilegios en la auditoría de las últimas 24h.</strong>
      </div>
    </div>
    <button type="button" class="audit-btn-danger-outline" @click="emit('openAudit')">
      <ClipboardList :size="14" />
      Inspeccionar en Auditoría
    </button>
  </div>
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
        <span class="alert-message">
          {{ alert.message }}
          <button
            v-if="isSecurityAuditAlert(alert.id)"
            type="button"
            class="alert-inline-audit-btn"
            @click="emit('openAudit')"
          >
            Ver detalle en Auditoría
          </button>
        </span>
        <button v-if="activeAlertIds.has(alert.id)" class="ack-button" @click="emit('acknowledge', alert.id)">
          <Check :size="14" /> Revisar
        </button>
        <span v-else class="reviewed"><Check :size="14" /> Revisada</span>
      </div>
    </div>
  </article>
  <p class="disclaimer"><AlertTriangle :size="14" /> Datos obtenidos de Genesys Cloud según permisos disponibles del OAuth.</p>
</template>
