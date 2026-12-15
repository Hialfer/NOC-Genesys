<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Copy,
  Cpu,
  Download,
  Filter,
  Globe,
  KeyRound,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  User
} from "@lucide/vue";
import type { AuditCategory, AuditQueryResult, RecentChange } from "../../types";
import { formatDateMedium, formatTimeSeconds } from "../../utils/formatters";

const props = defineProps<{
  audit: AuditQueryResult | null;
  fallbackChanges: RecentChange[];
  fallbackError: string | null;
  loading: boolean;
  error: string;
}>();

const MAX_AUDIT_RANGE_MS = 14 * 24 * 60 * 60 * 1000;

const emit = defineEmits<{
  filter: [range: { startDate: string; endDate: string }];
}>();

const startInput = ref("");
const endInput = ref("");
const searchText = ref("");
const selectedCategory = ref<string>("ALL");
const onlySecurityAlerts = ref(false);
const activePreset = ref<"1h" | "6h" | "24h" | "7d" | "14d" | "custom">("14d");
const rangeValidationError = ref("");
const copiedId = ref<string | null>(null);
const expandedProperties = ref<Record<string, boolean>>({});

function toDatetimeLocal(isoOrDate: string | Date): string {
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function initDefaultRange(): void {
  const now = new Date();
  const start = new Date(now.getTime() - MAX_AUDIT_RANGE_MS);
  startInput.value = toDatetimeLocal(start);
  endInput.value = toDatetimeLocal(now);
}

watch(
  () => props.audit,
  (next) => {
    if (next?.startDate && next?.endDate) {
      startInput.value = toDatetimeLocal(next.startDate);
      endInput.value = toDatetimeLocal(next.endDate);
    } else if (!startInput.value || !endInput.value) {
      initDefaultRange();
    }
  },
  { immediate: true }
);

const effectiveChanges = computed<RecentChange[]>(() => {
  if (props.audit) return props.audit.changes;
  return props.fallbackChanges;
});

const effectiveAvailable = computed(() => {
  if (props.audit) return props.audit.available;
  return props.fallbackError === null;
});

const effectiveError = computed(() => {
  if (props.error) return props.error;
  if (props.audit?.error) return props.audit.error;
  return props.fallbackError ?? "";
});

const criticalCount = computed(() =>
  effectiveChanges.value.filter((item) => item.securityFlag === "Crítica").length
);

const warningCount = computed(() =>
  effectiveChanges.value.filter((item) => item.securityFlag === "Advertencia").length
);

const flaggedEvents = computed(() =>
  effectiveChanges.value.filter((item) => item.securityFlag !== "Normal")
);

const uniqueActorsCount = computed(() => {
  const set = new Set<string>();
  for (const item of effectiveChanges.value) {
    const key = item.actorId || item.actorName || item.clientId || item.clientName;
    if (key) set.add(key);
  }
  return set.size;
});

const uniqueIpsCount = computed(() => {
  const set = new Set<string>();
  for (const item of effectiveChanges.value) {
    if (item.remoteIp) set.add(item.remoteIp);
  }
  return set.size;
});

const categoriesWithCounts = computed(() => {
  const counts = new Map<AuditCategory, number>();
  for (const item of effectiveChanges.value) {
    counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
});

const filteredChanges = computed(() => {
  const q = searchText.value.trim().toLowerCase();
  return effectiveChanges.value.filter((item) => {
    if (onlySecurityAlerts.value && item.securityFlag === "Normal") return false;
    if (selectedCategory.value !== "ALL" && item.category !== selectedCategory.value) return false;
    if (!q) return true;
    const haystack = [
      item.action,
      item.category,
      item.serviceName,
      item.entityType,
      item.actorName,
      item.actorId,
      item.actorEmail,
      item.clientName,
      item.clientId,
      item.entityName,
      item.entityId,
      item.remoteIp,
      item.detail,
      item.changesSummary,
      item.securityReason,
      ...item.propertyChanges.flatMap((p) => [p.property, ...p.oldValues, ...p.newValues])
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
});

function applyPreset(preset: "1h" | "6h" | "24h" | "7d" | "14d"): void {
  activePreset.value = preset;
  rangeValidationError.value = "";
  const hoursMap = { "1h": 1, "6h": 6, "24h": 24, "7d": 24 * 7, "14d": 24 * 14 };
  const end = new Date();
  const start = new Date(end.getTime() - hoursMap[preset] * 60 * 60 * 1000);
  startInput.value = toDatetimeLocal(start);
  endInput.value = toDatetimeLocal(end);
  emit("filter", { startDate: start.toISOString(), endDate: end.toISOString() });
}

function submitCustomRange(): void {
  rangeValidationError.value = "";
  const start = new Date(startInput.value);
  const end = new Date(endInput.value);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    rangeValidationError.value = "Seleccione fecha y hora válidas en ambos campos.";
    return;
  }
  if (start.getTime() >= end.getTime()) {
    rangeValidationError.value = "La fecha/hora 'Desde' debe ser anterior a 'Hasta'.";
    return;
  }
  if (end.getTime() - start.getTime() > MAX_AUDIT_RANGE_MS) {
    rangeValidationError.value = "El rango de auditoría no puede superar 14 días (límite de Genesys Cloud).";
    return;
  }
  activePreset.value = "custom";
  emit("filter", { startDate: start.toISOString(), endDate: end.toISOString() });
}

function toggleSecurityOnly(): void {
  onlySecurityAlerts.value = !onlySecurityAlerts.value;
}

function focusSecurityAlerts(): void {
  onlySecurityAlerts.value = true;
  selectedCategory.value = "ALL";
}

function toggleExpandedProps(id: string): void {
  expandedProperties.value[id] = !expandedProperties.value[id];
}

async function copyId(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    copiedId.value = value;
    setTimeout(() => {
      if (copiedId.value === value) copiedId.value = null;
    }, 1800);
  } catch {
    // clipboard unavailable in restricted browser context
  }
}

function exportCsv(): void {
  const headers = [
    "FechaISO",
    "Riesgo",
    "MotivoSeguridad",
    "Categoria",
    "Servicio",
    "TipoEntidad",
    "Accion",
    "Estado",
    "ActorNombre",
    "ActorID",
    "ActorEmail",
    "TipoActor",
    "ClienteOAuthNombre",
    "ClienteOAuthID",
    "EntidadNombre",
    "EntidadID",
    "IPOrigen",
    "ResumenCambios"
  ];
  const escapeCsv = (val: string | null | undefined) => {
    const str = String(val ?? "");
    return `"${str.replace(/"/g, '""')}"`;
  };
  const rows = filteredChanges.value.map((item) =>
    [
      item.time,
      item.securityFlag,
      item.securityReason,
      item.category,
      item.serviceName,
      item.entityType,
      item.action,
      item.status,
      item.actorName,
      item.actorId,
      item.actorEmail,
      item.actorType,
      item.clientName,
      item.clientId,
      item.entityName,
      item.entityId,
      item.remoteIp,
      item.changesSummary ?? item.detail
    ]
      .map(escapeCsv)
      .join(",")
  );
  const csvContent = `\uFEFF${headers.join(",")}\n${rows.join("\n")}`;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `auditoria-genesys-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function actorIcon(actorType: RecentChange["actorType"]) {
  if (actorType === "oauth_client") return KeyRound;
  if (actorType === "system") return Cpu;
  return User;
}
</script>

<template>
  <article class="panel audit-panel">
    <div class="audit-header">
      <div>
        <span class="eyebrow">AUDITORÍA Y SEGURIDAD GENESYS CLOUD</span>
        <h3>Registro detallado de auditoría e identidades</h3>
        <p class="audit-subtitle">
          Filtra eventos por fecha y hora exacta, inspecciona nombres e IDs reales de quien ejecutó cada acción y detecta cambios críticos de OAuth o privilegios.
        </p>
      </div>
      <div class="audit-header-actions">
        <button
          type="button"
          class="audit-btn-secondary"
          :disabled="loading"
          @click="activePreset !== 'custom' ? applyPreset(activePreset) : submitCustomRange()"
        >
          <RefreshCw :size="15" :class="{ 'audit-spin': loading }" />
          {{ loading ? "Consultando..." : "Actualizar" }}
        </button>
        <button
          type="button"
          class="audit-btn-secondary"
          :disabled="filteredChanges.length === 0"
          @click="exportCsv"
        >
          <Download :size="15" />
          Exportar CSV
        </button>
      </div>
    </div>

    <!-- Security Alert Banner -->
    <div
      v-if="criticalCount > 0 || warningCount > 0"
      class="audit-security-banner"
      :class="criticalCount > 0 ? 'audit-sec-crit' : 'audit-sec-warn'"
      role="alert"
    >
      <div class="audit-sec-left">
        <ShieldAlert :size="22" class="audit-sec-icon" />
        <div>
          <div class="audit-sec-title-row">
            <span class="audit-sec-badge" :class="criticalCount > 0 ? 'badge-crit' : 'badge-warn'">
              {{ criticalCount > 0 ? "ALERTA CRÍTICA DE SEGURIDAD" : "ADVERTENCIA DE SEGURIDAD" }}
            </span>
            <strong>
              {{ criticalCount > 0 ? `${criticalCount} cambio(s) crítico(s) en OAuth o acceso privilegiado (posible compromiso/hackeo)` : `${warningCount} evento(s) de seguridad requieren revisión` }}
            </strong>
          </div>
          <ul class="audit-sec-list">
            <li v-for="evt in flaggedEvents.slice(0, 4)" :key="`sec-${evt.id}`">
              <span class="audit-sec-time">{{ evt.time ? `${formatDateMedium(evt.time)} ${formatTimeSeconds(evt.time)}` : "Sin fecha" }}</span>
              <strong>{{ evt.securityReason || evt.action }}</strong>
              <span>· Actor: {{ evt.actorName || evt.clientName || evt.actorId || "Sistema" }}</span>
              <span v-if="evt.remoteIp">· IP: <code>{{ evt.remoteIp }}</code></span>
              <span v-if="evt.entityName || evt.entityId">· Recurso: {{ evt.entityName || evt.entityId }}</span>
            </li>
          </ul>
        </div>
      </div>
      <button type="button" class="audit-btn-danger-outline" @click="focusSecurityAlerts">
        <Filter :size="14" />
        {{ onlySecurityAlerts ? "Mostrando riesgo" : "Ver solo eventos de riesgo" }}
      </button>
    </div>

    <div v-else-if="effectiveAvailable && !loading" class="audit-security-banner audit-sec-ok">
      <div class="audit-sec-left">
        <ShieldCheck :size="20" class="audit-sec-icon" />
        <div class="audit-sec-title-row">
          <span class="audit-sec-badge badge-ok">SEGURIDAD VERIFICADA</span>
          <span>No se detectaron cambios críticos en clientes OAuth, rotación de secretos, asignación de roles ni ráfagas de acceso fallido en este rango.</span>
        </div>
      </div>
    </div>

    <!-- Date & Time Range Toolbar -->
    <section class="audit-range-bar" aria-label="Filtro de fecha y hora">
      <div class="audit-presets">
        <span class="audit-range-label">
          <CalendarClock :size="15" />
          Rango rápido:
        </span>
        <button
          v-for="preset in ([{ key: '1h', label: 'Última 1 h' }, { key: '6h', label: '6 horas' }, { key: '24h', label: '24 horas' }, { key: '7d', label: '7 días' }, { key: '14d', label: '14 días (máx.)' }] as const)"
          :key="preset.key"
          type="button"
          class="audit-preset-btn"
          :class="{ active: activePreset === preset.key }"
          :disabled="loading"
          @click="applyPreset(preset.key)"
        >
          {{ preset.label }}
        </button>
      </div>

      <form class="audit-datetime-form" @submit.prevent="submitCustomRange">
        <label class="audit-datetime-field">
          <span>Desde</span>
          <input v-model="startInput" type="datetime-local" required />
        </label>
        <label class="audit-datetime-field">
          <span>Hasta</span>
          <input v-model="endInput" type="datetime-local" required />
        </label>
        <button type="submit" class="primary-button audit-apply-btn" :disabled="loading">
          Consultar rango
        </button>
      </form>
    </section>

    <div v-if="rangeValidationError" class="table-message table-warning">
      {{ rangeValidationError }}
    </div>

    <!-- KPI Strip -->
    <section class="audit-kpi-grid">
      <div class="audit-kpi-card">
        <span>Eventos consultados</span>
        <strong>{{ effectiveChanges.length }}</strong>
        <small>Mostrando {{ filteredChanges.length }} tras filtros</small>
      </div>
      <div class="audit-kpi-card" :class="{ 'kpi-danger': criticalCount > 0 }">
        <span>Críticos OAuth / Privilegios</span>
        <strong>{{ criticalCount }}</strong>
        <small>Posible compromiso o escalación</small>
      </div>
      <div class="audit-kpi-card" :class="{ 'kpi-warn': warningCount > 0 }">
        <span>Advertencias de seguridad</span>
        <strong>{{ warningCount }}</strong>
        <small>Auth fallida o cambios de rol</small>
      </div>
      <div class="audit-kpi-card">
        <span>Actores / IPs únicas</span>
        <strong>{{ uniqueActorsCount }} <small>/ {{ uniqueIpsCount }} IPs</small></strong>
        <small>Identidades reales resueltas</small>
      </div>
    </section>

    <!-- Search & Category Filters -->
    <div class="audit-filter-bar">
      <label class="audit-search-input">
        <Search :size="16" />
        <input
          v-model="searchText"
          type="search"
          placeholder="Buscar por nombre real, ID de usuario/cliente/entidad, email, IP, acción o propiedad..."
        />
      </label>

      <label class="audit-select-wrap">
        <span>Categoría</span>
        <select v-model="selectedCategory">
          <option value="ALL">Todas ({{ effectiveChanges.length }})</option>
          <option v-for="[cat, count] in categoriesWithCounts" :key="cat" :value="cat">
            {{ cat }} ({{ count }})
          </option>
        </select>
      </label>

      <button
        type="button"
        class="audit-toggle-risk"
        :class="{ active: onlySecurityAlerts }"
        @click="toggleSecurityOnly"
      >
        <ShieldAlert :size="15" />
        Solo riesgo OAuth / Seguridad ({{ criticalCount + warningCount }})
      </button>
    </div>

    <!-- Error / Loading / Table -->
    <div v-if="effectiveError && !effectiveAvailable" class="table-message table-error">
      <strong>No disponible:</strong> {{ effectiveError }}
    </div>

    <div v-else-if="loading && effectiveChanges.length === 0" class="table-message">
      Consultando registros de auditoría e identidades en Genesys Cloud...
    </div>

    <div v-else-if="filteredChanges.length === 0" class="table-message">
      No se encontraron eventos de auditoría para los filtros o rango de fecha/hora seleccionados.
    </div>

    <div v-else class="audit-table-wrap">
      <div class="audit-table">
        <div class="audit-table-head">
          <span>Fecha / Hora e IP</span>
          <span>Riesgo y Categoría</span>
          <span>Quién lo hizo (Nombre e ID)</span>
          <span>Qué se hizo (Acción y Recurso)</span>
          <span>Detalle y Cambios</span>
        </div>

        <div
          v-for="item in filteredChanges"
          :key="item.id"
          class="audit-table-row"
          :class="{
            'audit-row-crit': item.securityFlag === 'Crítica',
            'audit-row-warn': item.securityFlag === 'Advertencia'
          }"
        >
          <!-- Column 1: Fecha / IP -->
          <div class="audit-cell-time">
            <strong>{{ item.time ? formatDateMedium(item.time) : "Sin fecha" }}</strong>
            <span class="audit-mono-time">{{ item.time ? formatTimeSeconds(item.time) : "—" }}</span>
            <span v-if="item.remoteIp" class="audit-ip-chip" title="IP de origen">
              <Globe :size="12" />
              {{ item.remoteIp }}
            </span>
          </div>

          <!-- Column 2: Riesgo / Categoría -->
          <div class="audit-cell-risk">
            <span
              class="audit-risk-badge"
              :class="{
                'risk-crit': item.securityFlag === 'Crítica',
                'risk-warn': item.securityFlag === 'Advertencia',
                'risk-ok': item.securityFlag === 'Normal'
              }"
            >
              <AlertTriangle v-if="item.securityFlag !== 'Normal'" :size="12" />
              {{ item.securityFlag }}
            </span>
            <span class="audit-cat-chip">{{ item.category }}</span>
            <span v-if="item.status && item.status !== 'SUCCESS'" class="audit-status-chip">
              {{ item.status }}
            </span>
          </div>

          <!-- Column 3: Quién lo hizo -->
          <div class="audit-cell-actor">
            <div class="audit-actor-title">
              <component :is="actorIcon(item.actorType)" :size="15" class="audit-actor-icon" />
              <strong>{{ item.actorName || item.clientName || "Sistema Genesys" }}</strong>
            </div>
            <span v-if="item.actorEmail" class="audit-subtext">{{ item.actorEmail }}</span>
            <div v-if="item.actorId" class="audit-id-row">
              <code>ID: {{ item.actorId }}</code>
              <button
                type="button"
                class="audit-copy-btn"
                title="Copiar ID del actor"
                @click="copyId(item.actorId)"
              >
                <Check v-if="copiedId === item.actorId" :size="12" />
                <Copy v-else :size="12" />
              </button>
            </div>
            <div v-if="item.clientName || item.clientId" class="audit-oauth-client-box">
              <KeyRound :size="12" />
              <span>
                OAuth: <strong>{{ item.clientName || "Cliente OAuth" }}</strong>
                <template v-if="item.clientId && item.clientId !== item.actorId">
                  · <code>{{ item.clientId }}</code>
                </template>
              </span>
            </div>
          </div>

          <!-- Column 4: Qué se hizo -->
          <div class="audit-cell-action">
            <div class="audit-action-line">
              <strong class="audit-action-verb">{{ item.action }}</strong>
              <span v-if="item.serviceName || item.entityType" class="audit-service-tag">
                {{ [item.serviceName, item.entityType].filter(Boolean).join(" · ") }}
              </span>
            </div>
            <div class="audit-entity-name">{{ item.entityName || item.detail }}</div>
            <div v-if="item.entityId" class="audit-id-row">
              <code>Recurso ID: {{ item.entityId }}</code>
              <button
                type="button"
                class="audit-copy-btn"
                title="Copiar ID del recurso"
                @click="copyId(item.entityId)"
              >
                <Check v-if="copiedId === item.entityId" :size="12" />
                <Copy v-else :size="12" />
              </button>
            </div>
          </div>

          <!-- Column 5: Detalle y cambios -->
          <div class="audit-cell-detail">
            <div
              v-if="item.securityReason"
              class="audit-security-reason"
              :class="item.securityFlag === 'Crítica' ? 'reason-crit' : 'reason-warn'"
            >
              <ShieldAlert :size="14" />
              <span>{{ item.securityReason }}</span>
            </div>
            <p v-if="item.changesSummary" class="audit-summary-text">{{ item.changesSummary }}</p>
            <p v-else class="audit-summary-muted">{{ item.detail }}</p>

            <div v-if="item.propertyChanges.length > 0" class="audit-prop-list">
              <div
                v-for="(prop, idx) in (expandedProperties[item.id] ? item.propertyChanges : item.propertyChanges.slice(0, 3))"
                :key="`${item.id}-prop-${idx}`"
                class="audit-prop-item"
              >
                <span class="audit-prop-name">{{ prop.property }}:</span>
                <span v-if="prop.oldValues.length" class="audit-prop-old">{{ prop.oldValues.join(", ") }}</span>
                <span v-if="prop.oldValues.length && prop.newValues.length" class="audit-prop-arrow">→</span>
                <span v-if="prop.newValues.length" class="audit-prop-new">{{ prop.newValues.join(", ") }}</span>
              </div>
              <button
                v-if="item.propertyChanges.length > 3"
                type="button"
                class="audit-prop-more-btn"
                @click="toggleExpandedProps(item.id)"
              >
                {{ expandedProperties[item.id] ? "Mostrar menos" : `Ver ${item.propertyChanges.length - 3} propiedad(es) más` }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </article>
</template>
