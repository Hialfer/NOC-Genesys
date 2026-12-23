<script setup lang="ts">
import { computed, ref } from "vue";
import { Activity, AlertTriangle, ChevronDown, ChevronRight, KeyRound, Network, ShieldAlert, X } from "@lucide/vue";
import type { DataActionsData, MonitoringSnapshot } from "../../types";
import { formatTimeShort } from "../../utils/formatters";
import MetricCard from "../MetricCard.vue";

const props = defineProps<{
  snapshot: MonitoringSnapshot;
  dataActions: DataActionsData | null;
  loading: boolean;
  error: string;
}>();

const expandedCategory = ref<string | null>(null);

// Detect if snapshot data is older than 5 minutes (stale)
const dataStale = computed(() => {
  if (!props.snapshot?.generatedAt) return false;
  const gen = new Date(props.snapshot.generatedAt);
  return Date.now() - gen.getTime() > 5 * 60 * 1000;
});
const severityFilter = ref<"all" | "errors" | "critical" | "warning">("all");
const searchQuery = ref("");

function getActionSeverity(action: DataActionsData["actions"][number]): "critical" | "warning" | "ok" {
  if (
    (action.errors5xx ?? 0) > 0 ||
    (action.errors429 ?? 0) > 0 ||
    ((action.errorPercent ?? 0) >= 5 && (action.errorCount ?? 0) > 0)
  ) {
    return "critical";
  }
  if ((action.errorCount ?? 0) > 0 || (action.percent95DurationSeconds ?? 0) >= 3) {
    return "warning";
  }
  return "ok";
}

const criticalActions = computed(() =>
  (props.dataActions?.actions ?? [])
    .filter((a) => getActionSeverity(a) === "critical")
    .sort((a, b) => (b.errorCount ?? 0) - (a.errorCount ?? 0))
);

const warningActions = computed(() =>
  (props.dataActions?.actions ?? [])
    .filter((a) => getActionSeverity(a) === "warning")
    .sort((a, b) => (b.errorCount ?? 0) - (a.errorCount ?? 0) || (b.percent95DurationSeconds ?? 0) - (a.percent95DurationSeconds ?? 0))
);

const failingActionsCount = computed(() =>
  (props.dataActions?.actions ?? []).filter((a) => (a.errorCount ?? 0) > 0).length
);

const hasActiveFilter = computed(() => severityFilter.value !== "all" || Boolean(searchQuery.value.trim()));

const actionsByCategory = computed(() => {
  const map = new Map<string, DataActionsData["actions"]>();
  const query = searchQuery.value.trim().toLocaleLowerCase();
  for (const action of props.dataActions?.actions ?? []) {
    if (severityFilter.value === "errors" && !(action.errorCount && action.errorCount > 0)) continue;
    if (severityFilter.value === "critical" && getActionSeverity(action) !== "critical") continue;
    if (severityFilter.value === "warning" && getActionSeverity(action) !== "warning") continue;
    if (query && !action.name.toLocaleLowerCase().includes(query) && !action.category.toLocaleLowerCase().includes(query)) {
      continue;
    }
    const list = map.get(action.category) ?? [];
    list.push(action);
    map.set(action.category, list);
  }
  for (const list of map.values()) {
    list.sort(
      (a, b) =>
        (b.errorCount ?? 0) - (a.errorCount ?? 0) ||
        (b.executions ?? 0) - (a.executions ?? 0) ||
        a.name.localeCompare(b.name)
    );
  }
  return map;
});

const visibleCategories = computed(() => {
  const categories = props.dataActions?.categories ?? [];
  if (!hasActiveFilter.value) return categories;
  return categories.filter((cat) => (actionsByCategory.value.get(cat.name)?.length ?? 0) > 0);
});

function toggleFilter(mode: "errors" | "critical" | "warning") {
  severityFilter.value = severityFilter.value === mode ? "all" : mode;
}

function toggleCategory(name: string) {
  expandedCategory.value = expandedCategory.value === name ? null : name;
}

function formatDuration(seconds: number | null): string {
  return seconds === null ? "—" : `${seconds}s`;
}

function formatCount(value: number | null): string {
  return value === null ? "—" : value.toLocaleString("es-ES");
}

const onlyActiveOAuth = ref(true);
const onlyRiskyOAuth = ref(false);

const activeOAuthClients = computed(() =>
  (props.dataActions?.oauthClients ?? []).filter((c) => c.state === "active")
);

const criticalOAuthClients = computed(() =>
  activeOAuthClients.value.filter((c) => c.securityRisk === "Crítico")
);

const warningOAuthClients = computed(() =>
  activeOAuthClients.value.filter((c) => c.securityRisk === "Advertencia")
);

const visibleOAuthClients = computed(() => {
  return (props.dataActions?.oauthClients ?? []).filter((c) => {
    if (onlyActiveOAuth.value && c.state !== "active") return false;
    if (onlyRiskyOAuth.value && c.securityRisk === "Seguro") return false;
    return true;
  });
});

function formatValidity(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds >= 86400) return `${Math.round(seconds / 86400)} d`;
  if (seconds >= 3600) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 60)} min`;
}

function formatDateShort(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" });
}
</script>

<template>
  <div class="section-title"><div><span class="eyebrow">DATA ACTIONS · TELEMETRÍA · MÉTRICAS DEL DÍA</span><h2>APIs e integraciones</h2></div></div>
  <div v-if="dataStale" class="data-stale-warning" style="color: #b71c1c; background:#ffebee; padding:8px; margin-bottom:8px; border-radius:4px; display:flex; align-items:center;">
    <AlertTriangle size="18" style="margin-right:6px;" />
    <span>Los datos pueden estar desactualizados (última actualización hace más de 5 minutos).</span>
  </div>
  <div class="metrics-grid">
    <MetricCard
      label="Data Actions configuradas"
      :value="dataActions?.total ?? (/permiso/i.test(error) ? 'Sin permisos' : 'Sin datos')"
      :detail="`Región ${snapshot.telephony.platformRegion}`"
      :icon="Activity"
    />
    <MetricCard
      label="Ejecuciones (Hoy)"
      :value="dataActions?.summary.executions == null ? (dataActions?.summary.metricsForbidden || /permiso/i.test(error) ? 'Sin permisos' : 'Sin datos') : dataActions.summary.executions.toLocaleString('es-ES')"
      :detail="`NOC: ${snapshot.integrations.rateLimits.requestsPerMinute ?? 0} req/min`"
      :icon="Activity"
      tone="green"
    />
    <MetricCard
      label="Error % (Hoy)"
      :value="dataActions?.summary.errorPercent == null ? (dataActions?.summary.metricsForbidden || /permiso/i.test(error) ? 'Sin permisos' : 'Sin datos') : `${dataActions.summary.errorPercent}%`"
      :detail="`${dataActions?.summary.errorCount ?? 0} fallidas · 429: ${dataActions?.summary.errors429 ?? 0} · 5xx: ${dataActions?.summary.errors5xx ?? 0}`"
      :icon="AlertTriangle"
      :tone="(dataActions?.summary.errorCount ?? 0) > 0 ? 'red' : 'green'"
    />
    <MetricCard
      label="Latencia P95 (Hoy)"
      :value="dataActions?.summary.percent95DurationSeconds == null ? (dataActions?.summary.executions === 0 ? '—' : (dataActions?.summary.metricsForbidden || /permiso/i.test(error) ? 'Sin permisos' : 'Sin datos')) : `${dataActions.summary.percent95DurationSeconds}s`"
      :detail="dataActions?.summary.executions === 0 ? 'Sin ejecuciones hoy' : `Prom. ${formatDuration(dataActions?.summary.averageDurationSeconds ?? null)} · P99 ${formatDuration(dataActions?.summary.percent99DurationSeconds ?? null)}`"
      :icon="X"
      tone="cyan"
    />
  </div>

  <article class="panel table-panel full-panel">
    <div class="panel-heading srtp-heading">
      <div>
        <span class="eyebrow">PERFORMANCE GENESYS CLOUD · DÍA DE HOY (DESDE 00:00)</span>
        <h3>Data Actions por categoría (click para desplegar detalle)</h3>
      </div>
      <div class="da-controls">
        <span v-if="loading && dataActions" class="cipher-empty">Actualizando…</span>
        <button
          type="button"
          class="da-filter-btn"
          :class="{ active: severityFilter === 'errors' }"
          @click="toggleFilter('errors')"
        >
          <AlertTriangle :size="13" />
          Solo con fallos ({{ failingActionsCount }})
        </button>
        <label class="srtp-search">
          <input v-model="searchQuery" type="search" placeholder="Buscar Data Action o categoría" />
        </label>
        <Network :size="18" />
      </div>
    </div>

    <div v-if="loading && !dataActions" class="table-message">Consultando Data Actions y métricas de ejecución…</div>
    <div v-else-if="error && !dataActions" class="table-message table-error">{{ error }}</div>
    <div v-else-if="dataActions" class="data-actions-panel">
      <div v-if="error" class="table-message table-error">{{ error }}</div>
      <div v-else-if="dataActions.summary.metricsError" class="table-message table-error">{{ dataActions.summary.metricsError }}</div>
      <div class="data-table da-category-table">
        <div class="table-head">
          <span>Categoría / Data Action</span>
          <span>Acciones</span>
          <span>Ejecuciones</span>
          <span>Prom.</span>
          <span>95%</span>
          <span>99%</span>
          <span>Error %</span>
        </div>

        <div class="table-row trunk-total-row">
          <strong>Resumen del día (Hoy)</strong>
          <span class="monospace">{{ dataActions.total }}</span>
          <span class="monospace">{{ formatCount(dataActions.summary.executions) }}</span>
          <span class="monospace">{{ formatDuration(dataActions.summary.averageDurationSeconds) }}</span>
          <span class="monospace">{{ formatDuration(dataActions.summary.percent95DurationSeconds) }}</span>
          <span class="monospace">{{ formatDuration(dataActions.summary.percent99DurationSeconds) }}</span>
          <span>
            <span
              v-if="dataActions.summary.errorPercent != null"
              class="saturation-chip"
              :class="{
                'sat-critical': dataActions.summary.errorPercent >= 5,
                'sat-warning': dataActions.summary.errorPercent > 0 && dataActions.summary.errorPercent < 5,
                'sat-ok': dataActions.summary.errorPercent === 0
              }"
            >{{ dataActions.summary.errorPercent }}%</span>
            <span v-else class="cipher-empty">—</span>
          </span>
        </div>

        <div v-if="visibleCategories.length === 0" class="table-message">
          No hay categorías ni Data Actions que coincidan con el filtro actual.
        </div>

        <template v-for="category in visibleCategories" :key="category.name">
          <button
            type="button"
            class="table-row da-category-row"
            :class="{
              expanded: expandedCategory === category.name || hasActiveFilter,
              'trunk-saturated': (category.errorPercent ?? 0) >= 5,
              'trunk-warning': (category.errorCount ?? 0) > 0 && (category.errorPercent ?? 0) < 5
            }"
            @click="toggleCategory(category.name)"
          >
            <span class="da-category-name">
              <ChevronDown
                v-if="expandedCategory === category.name || hasActiveFilter"
                :size="15"
              />
              <ChevronRight v-else :size="15" />
              <strong>{{ category.name }}</strong>
            </span>
            <span class="monospace">{{ category.count }}</span>
            <span class="monospace">{{ formatCount(category.executions) }}</span>
            <span class="monospace">{{ formatDuration(category.averageDurationSeconds) }}</span>
            <span class="monospace">{{ formatDuration(category.percent95DurationSeconds) }}</span>
            <span class="monospace">{{ formatDuration(category.percent99DurationSeconds) }}</span>
            <span>
              <span
                v-if="category.errorPercent != null"
                class="saturation-chip"
                :class="{
                  'sat-critical': category.errorPercent >= 5,
                  'sat-warning': (category.errorCount ?? 0) > 0 && category.errorPercent < 5,
                  'sat-ok': category.errorCount === 0
                }"
              >
                {{ category.errorPercent }}%
                <template v-if="category.errorCount"> ({{ category.errorCount }})</template>
              </span>
              <span v-else class="cipher-empty">—</span>
            </span>
          </button>

          <div
            v-if="expandedCategory === category.name || hasActiveFilter"
            class="da-nested-list"
          >
            <div
              v-for="action in (actionsByCategory.get(category.name) ?? [])"
              :key="action.id"
              class="table-row da-action-row"
              :class="{
                'trunk-saturated': getActionSeverity(action) === 'critical',
                'trunk-warning': getActionSeverity(action) === 'warning'
              }"
            >
              <div class="da-action-info">
                <strong>{{ action.name }}</strong>
                <span class="trunk-state">
                  v{{ action.version ?? "—" }} · {{ action.secure ? "Seguro" : "Estándar" }}
                  <span v-for="st in action.errorStatuses" :key="st" class="da-status-pill">HTTP {{ st }}</span>
                </span>
              </div>
              <span class="monospace">—</span>
              <span class="monospace">{{ formatCount(action.executions) }}</span>
              <span class="monospace">{{ formatDuration(action.averageDurationSeconds) }}</span>
              <span class="monospace">{{ formatDuration(action.percent95DurationSeconds) }}</span>
              <span class="monospace">{{ formatDuration(action.percent99DurationSeconds) }}</span>
              <span>
                <span
                  v-if="action.errorPercent != null"
                  class="saturation-chip"
                  :class="{
                    'sat-critical': getActionSeverity(action) === 'critical',
                    'sat-warning': getActionSeverity(action) === 'warning',
                    'sat-ok': getActionSeverity(action) === 'ok'
                  }"
                >
                  {{ action.errorPercent }}%
                  <template v-if="action.errorCount"> ({{ action.errorCount }})</template>
                </span>
                <span v-else class="cipher-empty">—</span>
              </span>
            </div>
          </div>
        </template>
      </div>

      <div class="platform-health-grid">
        <div><span>OAuth</span><strong>{{ dataActions.platformHealth.oauthStatus }}</strong></div>
        <div><span>Región</span><strong>{{ dataActions.platformHealth.region }}</strong></div>
        <div><span>Token / vigencia</span><strong>{{ dataActions.platformHealth.oauthExpiresInSeconds === null ? "Sin datos" : `${Math.round(dataActions.platformHealth.oauthExpiresInSeconds / 60)} min` }}</strong></div>
        <div><span>Latencia inventario</span><strong>{{ dataActions.platformHealth.inventoryLatencyMs }} ms</strong></div>
      </div>
      <div
        v-if="
          (dataActions.platformHealth.http429 ?? 0) > 0 ||
          (dataActions.platformHealth.http500 ?? 0) > 0 ||
          (dataActions.platformHealth.http502 ?? 0) > 0 ||
          (dataActions.platformHealth.http503 ?? 0) > 0 ||
          (dataActions.platformHealth.http504 ?? 0) > 0 ||
          (dataActions.platformHealth.timeoutCount ?? 0) > 0
        "
        class="http-health-grid"
      >
        <div><span>429 Throttling (NOC)</span><strong>{{ dataActions.platformHealth.http429 === null ? "Sin datos" : dataActions.platformHealth.http429 }}</strong></div>
        <div><span>500 Internal (NOC)</span><strong>{{ dataActions.platformHealth.http500 === null ? "Sin datos" : dataActions.platformHealth.http500 }}</strong></div>
        <div><span>502 Bad Gateway</span><strong>{{ dataActions.platformHealth.http502 === null ? "Sin datos" : dataActions.platformHealth.http502 }}</strong></div>
        <div><span>503 Unavailable</span><strong>{{ dataActions.platformHealth.http503 === null ? "Sin datos" : dataActions.platformHealth.http503 }}</strong></div>
        <div><span>504 Timeout</span><strong>{{ dataActions.platformHealth.http504 === null ? "Sin datos" : dataActions.platformHealth.http504 }}</strong></div>
        <div><span>Timeouts (NOC)</span><strong>{{ dataActions.platformHealth.timeoutCount === null ? "Sin datos" : dataActions.platformHealth.timeoutCount }}</strong></div>
      </div>
    </div>
  </article>

  <article v-if="dataActions" class="panel table-panel full-panel">
    <div class="panel-heading srtp-heading">
      <div>
        <span class="eyebrow">SEGURIDAD OAUTH · CLIENTES ACTIVOS Y RIESGO</span>
        <h3>Clientes OAuth activos ({{ activeOAuthClients.length }} / {{ dataActions.oauthClients.length }})</h3>
      </div>
      <div class="da-controls">
        <button
          type="button"
          class="da-filter-btn oauth-toggle"
          :class="{ active: onlyActiveOAuth }"
          @click="onlyActiveOAuth = !onlyActiveOAuth"
        >
          Solo activos ({{ activeOAuthClients.length }})
        </button>
        <button
          type="button"
          class="da-filter-btn"
          :class="{ active: onlyRiskyOAuth }"
          @click="onlyRiskyOAuth = !onlyRiskyOAuth"
        >
          <ShieldAlert :size="13" />
          Con riesgo ({{ criticalOAuthClients.length + warningOAuthClients.length }})
        </button>
        <KeyRound :size="18" />
      </div>
    </div>

    <div v-if="dataActions.oauthError" class="table-message table-error">{{ dataActions.oauthError }}</div>
    <template v-else>
      <div v-if="visibleOAuthClients.length === 0" class="table-message">
        No hay clientes OAuth que coincidan con el filtro seleccionado.
      </div>
      <div v-else class="data-table oauth-table">
        <div class="table-head">
          <span>Cliente OAuth</span>
          <span>Servicio / Uso</span>
          <span>Roles y alcance</span>
          <span>Seguridad / Vigencia</span>
          <span>Riesgo</span>
        </div>
        <div
          v-for="client in visibleOAuthClients"
          :key="client.id"
          class="table-row"
          :class="{
            'trunk-saturated': client.securityRisk === 'Crítico',
            'trunk-warning': client.securityRisk === 'Advertencia'
          }"
        >
          <div class="da-action-info">
            <strong>{{ client.name }}</strong>
            <span class="trunk-state">
              {{ client.state === "active" ? "Activo" : "Inactivo" }}
              <template v-if="client.dateCreated"> · Creado {{ formatDateShort(client.dateCreated) }}</template>
              <template v-if="client.dateModified"> · Mod. {{ formatDateShort(client.dateModified) }} {{ formatTimeShort(client.dateModified) }}</template>
            </span>
          </div>
          <span>{{ client.serviceUsage }}</span>
          <div class="cipher-list">
            <span v-for="role in client.roles.slice(0, 3)" :key="role" class="cipher-chip">{{ role }}</span>
            <span v-if="client.roles.length > 3" class="cipher-empty">+{{ client.roles.length - 3 }}</span>
            <span v-if="client.allDivisions" class="da-status-pill">Todas las divisiones (*)</span>
          </div>
          <div class="da-action-info">
            <span
              class="monospace"
              title="Duración máxima configurada para cada token emitido por este cliente OAuth. Genesys Cloud no expone la fecha de emisión del token activo."
            >TTL token: {{ formatValidity(client.accessTokenValiditySeconds) }}</span>
            <span
              v-if="client.accessTokenValiditySeconds !== null && client.accessTokenValiditySeconds > 86400"
              class="trunk-state"
            >Duración por emisión (sin fecha de expiración en API)</span>
            <span class="trunk-state">
              {{ client.allowedIPAddresses.length ? `IPs: ${client.allowedIPAddresses.join(", ")}` : "Sin restricción IP" }}
            </span>
          </div>
          <div class="da-action-info">
            <span
              class="saturation-chip"
              :class="{
                'sat-critical': client.securityRisk === 'Crítico',
                'sat-warning': client.securityRisk === 'Advertencia',
                'sat-ok': client.securityRisk === 'Seguro'
              }"
            >{{ client.securityRisk }}</span>
            <span v-if="client.riskReasons.length" class="trunk-state">{{ client.riskReasons.join(" · ") }}</span>
          </div>
        </div>
      </div>
    </template>
  </article>
</template>
