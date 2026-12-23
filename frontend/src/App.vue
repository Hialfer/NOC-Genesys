<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { Activity, Bell, LogOut, Pause, Play, RefreshCw } from "@lucide/vue";
import { setApiToken } from "./api";
import DashboardView from "./components/DashboardView.vue";
import ExternalStatusWidgets from "./components/ExternalStatusWidgets.vue";
import OrganizationSidebar from "./components/OrganizationSidebar.vue";
import WallboardView from "./components/WallboardView.vue";
import { useNocDashboard } from "./composables/useNocDashboard";
import { useOperationsWallboard } from "./composables/useOperationsWallboard";
import type { ServiceStatus } from "./types";

const {
  organizations,
  selectedOrganizationId,
  selectedOrganization,
  snapshot,
  search,
  selectedRegion,
  regions,
  filteredOrganizations,
  refreshSeconds,
  isPaused,
  isLoadingOrganizations,
  isLoadingSnapshot,
  isLoadingWallboard,
  errorMessage,
  activeAlerts,
  refreshTick,
  lastRefreshForced,
  globalView,
  wallboardCards,
  loadOrganizations,
  loadSnapshot,
  loadWallboard,
  acknowledgeAlert,
  disconnect
} = useNocDashboard();

const wallboard = useOperationsWallboard(wallboardCards);
const {
  sortBy,
  filterBy,
  regionFilter,
  regions: wallboardRegions,
  visibleCards,
  formatAlertCount,
  statusClass
} = wallboard;

const apiTokenInput = ref("");
const openAlertsTick = ref(0);
const bellBadgeDismissed = ref(false);

function handleNotificationClick(): void {
  bellBadgeDismissed.value = true;
  if (!globalView.value && selectedOrganization.value) {
    openAlertsTick.value++;
    return;
  }
  globalView.value = true;
  filterBy.value = "alerts";
  sortBy.value = "alerts";
}
const requiresToken = computed(() =>
  errorMessage.value.toLocaleLowerCase().includes("token de acceso")
);

function submitApiToken(): void {
  setApiToken(apiTokenInput.value);
  void loadOrganizations();
}

const now = ref(new Date());
let clockTimer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  clockTimer = setInterval(() => {
    now.value = new Date();
  }, 30_000);
});
onUnmounted(() => {
  if (clockTimer) clearInterval(clockTimer);
});

const clockFormatter = new Intl.DateTimeFormat("es", {
  weekday: "short",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit"
});

const currentTime = computed(() => clockFormatter.format(now.value));
const globalAlertCount = computed(() =>
  wallboardCards.value.reduce((total, card) => total + card.alertsCount, 0)
);
const sidebarAlertCounts = computed(() => {
  const counts: Record<string, number> = {};
  for (const card of wallboardCards.value) {
    if (card.alertsCount > 0) counts[card.organizationId] = card.alertsCount;
  }
  if (selectedOrganization.value) {
    counts[selectedOrganization.value.id] = activeAlerts.value.length;
  }
  return counts;
});
const sidebarStatuses = computed(() => {
  const statuses: Record<string, ServiceStatus> = {};
  for (const card of wallboardCards.value) {
    statuses[card.organizationId] = card.overallStatus;
  }
  if (snapshot.value) {
    statuses[snapshot.value.organizationId] = snapshot.value.overallStatus;
  }
  return statuses;
});
</script>

<template>
  <div class="app-shell">
    <OrganizationSidebar
      :organizations="organizations"
      :filtered-organizations="filteredOrganizations"
      :selected-id="selectedOrganizationId"
      :search="search"
      :selected-region="selectedRegion"
      :regions="regions"
      :loading="isLoadingOrganizations"
      :alert-counts="sidebarAlertCounts"
      :status-by-organization="sidebarStatuses"
      @update:selected-id="
        selectedOrganizationId = $event;
        globalView = false;
      "
      @update:search="search = $event"
      @update:selected-region="selectedRegion = $event"
    />
    <main class="main-area">
      <header class="topbar">
        <div class="topbar-title">
          <span class="topbar-icon"><Activity :size="17" /></span>
          <button class="topbar-link" @click="globalView = true">Centro de operaciones</button>
          <span class="topbar-divider">/</span>
          <span class="topbar-muted">{{ globalView ? "Todas las organizaciones" : "Vista general" }}</span>
        </div>
        <div class="topbar-actions">
          <ExternalStatusWidgets />
          <span class="clock">{{ currentTime }}</span>
          <label class="refresh-select">
            <span>Actualizar</span>
            <select v-model.number="refreshSeconds" aria-label="Intervalo de actualización">
              <option :value="5">5 s</option>
              <option :value="15">15 s</option>
              <option :value="30">30 s</option>
              <option :value="60">60 s</option>
            </select>
          </label>
          <button
            class="icon-button"
            :title="isPaused ? 'Reanudar actualización' : 'Pausar actualización'"
            @click="isPaused = !isPaused"
          >
            <Play v-if="isPaused" :size="16" /><Pause v-else :size="16" />
          </button>
          <button
            class="icon-button refresh-button"
            title="Actualizar ahora"
            :disabled="globalView ? isLoadingWallboard : isLoadingSnapshot || !selectedOrganizationId"
            @click="globalView ? loadWallboard(true) : loadSnapshot(true)"
          >
            <RefreshCw :size="16" />
          </button>
          <button
            class="notification-button"
            :title="globalView || !selectedOrganization ? 'Filtrar organizaciones con alertas' : 'Ir a pestaña Alertas'"
            @click="handleNotificationClick"
          >
            <Bell :size="16" />
            <span v-if="!bellBadgeDismissed && (globalView ? globalAlertCount : activeAlerts.length)">{{
              globalView ? globalAlertCount : activeAlerts.length
            }}</span>
          </button>
          <button
            class="disconnect-button"
            title="Desconectar organización"
            :disabled="!selectedOrganizationId"
            @click="disconnect"
          >
            <LogOut :size="16" />
            <span>Desconectar</span>
          </button>
          <div class="avatar">N</div>
        </div>
      </header>
      <div v-if="errorMessage" class="error-banner" role="alert">
        <span class="error-symbol">!</span>
        <div>
          <strong>No se pudo actualizar el tablero</strong>
          <span>{{ errorMessage }}</span>
        </div>
        <template v-if="requiresToken">
          <input
            v-model="apiTokenInput"
            type="password"
            placeholder="NOC API Token"
            style="padding: 6px 8px; border-radius: 4px; border: 1px solid #79454f; background: #140c0f; color: #fff; font-size: 11px;"
            @keyup.enter="submitApiToken"
          />
          <button @click="submitApiToken">Autenticar</button>
        </template>
        <button
          v-else
          @click="globalView ? loadWallboard(true) : selectedOrganizationId ? loadSnapshot(true) : loadOrganizations()"
          aria-label="Reintentar"
        >
          Reintentar
        </button>
      </div>
      <WallboardView
        v-if="globalView"
        :cards="wallboardCards"
        :visible-cards="visibleCards"
        :regions="wallboardRegions"
        :sort-by="sortBy"
        :filter-by="filterBy"
        :region-filter="regionFilter"
        :normalize-status="wallboard.normalizeStatus"
        :status-class="statusClass"
        :format-alert-count="formatAlertCount"
        @update:sort-by="sortBy = $event"
        @update:filter-by="filterBy = $event"
        @update:region-filter="regionFilter = $event"
        @select-organization="
          selectedOrganizationId = $event;
          globalView = false;
        "
        @close-global="
          if (!selectedOrganizationId && organizations.length) {
            selectedOrganizationId = organizations[0].id;
          }
          globalView = false;
        "
      />
      <DashboardView
        v-else-if="selectedOrganization"
        :organization="selectedOrganization"
        :snapshot="snapshot"
        :active-alerts="activeAlerts"
        :loading="isLoadingSnapshot"
        :refresh-tick="refreshTick"
        :last-refresh-forced="lastRefreshForced"
        :open-alerts-tick="openAlertsTick"
        @acknowledge="acknowledgeAlert"
        @refresh-now="loadSnapshot(true)"
      />
      <div v-else class="welcome-state">
        <div class="welcome-grid"></div>
        <div class="welcome-content">
          <div class="welcome-mark"><Activity :size="30" /></div>
          <span class="eyebrow">NETWORK OPERATIONS CENTER</span>
          <h1>{{ organizations.length ? "Selecciona una organización" : "Centro de operaciones" }}</h1>
          <p>
            {{
              errorMessage ||
              (organizations.length
                ? "Elige un cliente en el panel para consultar su estado operativo."
                : "Carga organizaciones desde el archivo configurado para iniciar el monitoreo.")
            }}
          </p>
          <button class="primary-button" @click="loadOrganizations()">
            <RefreshCw :size="15" /> {{ organizations.length ? "Recargar" : "Reintentar conexión" }}
          </button>
        </div>
        <div class="welcome-footer">
          <span><i class="live-pulse"></i> Sistema NOC</span>
          <span>Datos reales de Genesys Cloud según permisos disponibles</span>
        </div>
      </div>
    </main>
  </div>
</template>
