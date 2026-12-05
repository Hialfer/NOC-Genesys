import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { fetchMonitoring, fetchOrganizations, fetchWallboard } from "../api";
import type { MonitoringSnapshot, Organization, WallboardCard } from "../types";

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function useNocDashboard() {
  const organizations = ref<Organization[]>([]);
  const selectedOrganizationId = ref("");
  const snapshot = ref<MonitoringSnapshot | null>(null);
  const globalView = ref(true);
  const wallboardCards = ref<WallboardCard[]>([]);
  const search = ref("");
  const selectedRegion = ref("");
  const refreshSeconds = ref(15);
  const isPaused = ref(false);
  const isLoadingOrganizations = ref(false);
  const isLoadingSnapshot = ref(false);
  const isLoadingWallboard = ref(false);
  const errorMessage = ref("");
  const acknowledgedAlertIds = ref<Set<string>>(new Set());
  const refreshTick = ref(0);
  const lastRefreshForced = ref(false);

  let refreshTimer: ReturnType<typeof setInterval> | undefined;
  let snapshotController: AbortController | null = null;
  let wallboardController: AbortController | null = null;

  const selectedOrganization = computed(() =>
    organizations.value.find((organization) => organization.id === selectedOrganizationId.value) ?? null
  );
  const regions = computed(() =>
    [...new Set(organizations.value.map((organization) => organization.region))].sort()
  );
  const filteredOrganizations = computed(() => {
    const query = search.value.trim().toLocaleLowerCase();
    return organizations.value.filter(
      (organization) =>
        (!query || organization.nombre.toLocaleLowerCase().includes(query)) &&
        (!selectedRegion.value || organization.region === selectedRegion.value)
    );
  });
  const activeAlerts = computed(() =>
    (snapshot.value?.alerts ?? []).filter((alert) => !acknowledgedAlertIds.value.has(alert.id))
  );

  async function loadOrganizations(): Promise<void> {
    isLoadingOrganizations.value = true;
    errorMessage.value = "";
    try {
      organizations.value = await fetchOrganizations();
      if (selectedOrganizationId.value && !organizations.value.some((organization) => organization.id === selectedOrganizationId.value)) {
        selectedOrganizationId.value = "";
      }
      if (!globalView.value && !selectedOrganizationId.value) {
        selectedOrganizationId.value = organizations.value[0]?.id ?? "";
      }
    } catch (error) {
      organizations.value = [];
      selectedOrganizationId.value = "";
      snapshot.value = null;
      errorMessage.value =
        error instanceof Error ? error.message : "No se pudieron cargar las organizaciones.";
    } finally {
      isLoadingOrganizations.value = false;
    }
  }

  async function loadWallboard(force = false): Promise<void> {
    wallboardController?.abort();
    const controller = new AbortController();
    wallboardController = controller;
    isLoadingWallboard.value = true;
    try {
      wallboardCards.value = await fetchWallboard(force, controller.signal);
    } catch (error) {
      if (isAbortError(error)) return;
      wallboardCards.value = [];
      errorMessage.value = error instanceof Error ? error.message : "No se pudo cargar el wallboard.";
    } finally {
      if (wallboardController === controller) {
        wallboardController = null;
        isLoadingWallboard.value = false;
      }
    }
  }

  async function loadSnapshot(force = false): Promise<void> {
    const organizationId = selectedOrganizationId.value;
    snapshotController?.abort();

    if (!organizationId) {
      snapshotController = null;
      isLoadingSnapshot.value = false;
      snapshot.value = null;
      return;
    }

    if (snapshot.value?.organizationId !== organizationId) {
      snapshot.value = null;
    }

    const controller = new AbortController();
    snapshotController = controller;
    isLoadingSnapshot.value = true;
    errorMessage.value = "";

    try {
      const nextSnapshot = await fetchMonitoring(organizationId, force, controller.signal);
      if (controller.signal.aborted) return;
      snapshot.value = nextSnapshot;
      acknowledgedAlertIds.value = new Set(
        [...acknowledgedAlertIds.value].filter((id) =>
          nextSnapshot.alerts.some((alert) => alert.id === id)
        )
      );
      lastRefreshForced.value = force;
      refreshTick.value++;
    } catch (error) {
      if (isAbortError(error)) return;
      errorMessage.value = error instanceof Error ? error.message : "No se pudo cargar el monitoreo.";
    } finally {
      if (snapshotController === controller) {
        snapshotController = null;
        isLoadingSnapshot.value = false;
      }
    }
  }

  function acknowledgeAlert(id: string): void {
    acknowledgedAlertIds.value = new Set(acknowledgedAlertIds.value).add(id);
  }

  function disconnect(): void {
    snapshotController?.abort();
    snapshotController = null;
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = undefined;
    selectedOrganizationId.value = "";
    isLoadingSnapshot.value = false;
    snapshot.value = null;
    acknowledgedAlertIds.value = new Set();
    errorMessage.value = "";
  }

  function configureRefresh(): void {
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = undefined;
    if (!isPaused.value) {
      refreshTimer = setInterval(() => {
        if (globalView.value) void loadWallboard();
        else if (selectedOrganizationId.value) void loadSnapshot();
      }, refreshSeconds.value * 1000);
    }
  }

  watch(selectedOrganizationId, () => {
    acknowledgedAlertIds.value = new Set();
    void loadSnapshot();
    configureRefresh();
  });
  watch([refreshSeconds, isPaused, globalView], configureRefresh, { immediate: true });
  watch(
    globalView,
    (active) => {
      if (active) void loadWallboard();
    },
    { immediate: true }
  );

  onMounted(() => void loadOrganizations());
  onUnmounted(() => {
    snapshotController?.abort();
    wallboardController?.abort();
    if (refreshTimer) clearInterval(refreshTimer);
  });

  return {
    organizations,
    globalView,
    wallboardCards,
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
    loadOrganizations,
    loadSnapshot,
    loadWallboard,
    acknowledgeAlert,
    disconnect
  };
}
