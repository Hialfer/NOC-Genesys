<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { Building2, ChevronRight, Search } from "@lucide/vue";
import type { Organization, ServiceStatus } from "../types";
import StatusBadge from "./StatusBadge.vue";

const props = defineProps<{
  organizations: Organization[];
  filteredOrganizations: Organization[];
  selectedId: string;
  search: string;
  selectedRegion: string;
  regions: string[];
  loading: boolean;
  alertCounts?: Record<string, number>;
  statusByOrganization: Record<string, ServiceStatus>;
}>();

const emit = defineEmits<{
  "update:selectedId": [id: string];
  "update:search": [value: string];
  "update:selectedRegion": [value: string];
}>();

const searchInput = ref<HTMLInputElement | null>(null);

function handleSlashShortcut(event: KeyboardEvent): void {
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
    return;
  }
  event.preventDefault();
  searchInput.value?.focus();
}

onMounted(() => window.addEventListener("keydown", handleSlashShortcut));
onUnmounted(() => window.removeEventListener("keydown", handleSlashShortcut));

function organizationStatus(organizationId: string): ServiceStatus {
  return props.statusByOrganization[organizationId] ?? "Sin datos";
}
</script>

<template>
  <aside class="sidebar">
    <div class="brand">
      <div class="brand-mark"><span></span><span></span><span></span><span></span></div>
      <div>
        <strong>OPS<span class="brand-accent">CENTER</span></strong>
        <small>GENESYS CLOUD NOC</small>
      </div>
    </div>

    <div class="sidebar-title">
      <div>
        <span class="eyebrow">OPERACIÓN</span>
        <h2>Organizaciones</h2>
      </div>
      <span class="count-pill">{{ organizations.length }}</span>
    </div>

    <label class="search-box">
      <Search :size="16" />
      <input ref="searchInput" :value="search" placeholder="Buscar organización..." @input="emit('update:search', ($event.target as HTMLInputElement).value)" />
      <kbd>/</kbd>
    </label>

    <label class="select-filter">
      <span>Región</span>
      <select :value="selectedRegion" @change="emit('update:selectedRegion', ($event.target as HTMLSelectElement).value)">
        <option value="">Todas las regiones</option>
        <option v-for="region in regions" :key="region" :value="region">{{ region }}</option>
      </select>
    </label>

    <div class="org-list">
      <button
        v-for="organization in filteredOrganizations"
        :key="organization.id"
        class="org-item"
        :class="{ selected: selectedId === organization.id }"
        @click="emit('update:selectedId', organization.id)"
      >
        <span class="org-icon"><Building2 :size="17" /></span>
        <span class="org-copy">
          <strong>{{ organization.nombre }}</strong>
          <small>{{ organization.region }} <span>·</span> {{ organization.ambiente }}</small>
          <StatusBadge :status="organizationStatus(organization.id)" />
          <span v-if="alertCounts?.[organization.id]" class="org-alert-count">{{ alertCounts[organization.id] }} alerta{{ alertCounts[organization.id] === 1 ? '' : 's' }}</span>
        </span>
        <ChevronRight class="org-chevron" :size="16" />
      </button>
      <div v-if="!loading && filteredOrganizations.length === 0" class="empty-list">
        {{ organizations.length ? "No hay resultados para estos filtros." : "No se encontraron organizaciones." }}
      </div>
      <div v-if="loading" class="empty-list">Cargando organizaciones…</div>
    </div>

    <div class="sidebar-footer">
      <span class="live-pulse"></span>
      <span>Fuentes de monitoreo</span>
      <strong>GENESYS CLOUD</strong>
    </div>
  </aside>
</template>
