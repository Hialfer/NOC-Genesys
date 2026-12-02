import { computed, ref, type Ref } from "vue";
import type { ServiceStatus, WallboardCard } from "../types";

export type WallboardSort = "severity" | "alerts" | "name";
export type WallboardFilter = "all" | "alerts" | "degraded";

export function useOperationsWallboard(cards: Ref<WallboardCard[]>) {
  const sortBy = ref<WallboardSort>("severity");
  const filterBy = ref<WallboardFilter>("all");
  const regionFilter = ref("");

  const regions = computed(() =>
    [...new Set(cards.value.map((card) => card.region).filter(Boolean))].sort()
  );

  function normalizeStatus(status: string): ServiceStatus {
    if (status.includes("Crít")) return "Crítico";
    if (status.includes("Degrad")) return "Degradado";
    if (status.includes("Sin datos")) return "Sin datos";
    return "Operativo";
  }

  function severityRank(card: WallboardCard): number {
    const status = normalizeStatus(card.overallStatus);
    if (status === "Crítico") return 0;
    if (card.alertsCount > 0) return 1;
    if (status === "Degradado" || (card.slaPercent !== null && card.slaPercent < 80)) return 2;
    if (status === "Sin datos") return 3;
    return 4;
  }

  const visibleCards = computed(() => {
    const filtered = cards.value.filter((card) => {
      if (regionFilter.value && card.region !== regionFilter.value) return false;
      if (filterBy.value === "alerts" && card.alertsCount === 0) return false;
      if (filterBy.value === "degraded") {
        const status = normalizeStatus(card.overallStatus);
        if (status !== "Degradado" && status !== "Crítico" && status !== "Sin datos") return false;
      }
      return true;
    });

    return [...filtered].sort((left, right) => {
      if (sortBy.value === "name") {
        return left.organizationName.localeCompare(right.organizationName);
      }
      if (sortBy.value === "alerts") {
        return right.alertsCount - left.alertsCount ||
          severityRank(left) - severityRank(right) ||
          left.organizationName.localeCompare(right.organizationName);
      }
      return severityRank(left) - severityRank(right) ||
        right.alertsCount - left.alertsCount ||
        left.organizationName.localeCompare(right.organizationName);
    });
  });

  function formatSla(card: WallboardCard): string {
    return card.slaPercent === null
      ? "SLA sin datos"
      : `SLA ${card.slaPercent.toFixed(1).replace(".0", "")}%`;
  }

  function formatAlertCount(card: WallboardCard): string {
    if (!card.availability.alerts) return "Alertas sin datos";
    return `${card.alertsCount} alerta${card.alertsCount === 1 ? "" : "s"}`;
  }

  function statusClass(status: string): string {
    return `status-${normalizeStatus(status).toLocaleLowerCase().replaceAll(" ", "-")}`;
  }

  return {
    sortBy,
    filterBy,
    regionFilter,
    regions,
    visibleCards,
    normalizeStatus,
    formatSla,
    formatAlertCount,
    statusClass
  };
}
