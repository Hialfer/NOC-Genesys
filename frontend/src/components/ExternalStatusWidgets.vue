<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  RefreshCw,
  X,
  XCircle
} from "@lucide/vue";
import {
  fetchExternalStatus,
  type ExternalProviderSummary,
  type ExternalStatusResponse
} from "../api";

const statusData = ref<ExternalStatusResponse | null>(null);
const loading = ref(false);
const activePopover = ref<"meta" | "genesys" | "aws" | null>(null);
const expandedComponent = ref<string | null>(null);
const rootRef = ref<HTMLElement | null>(null);

let pollTimer: ReturnType<typeof setInterval> | undefined;
let abortController: AbortController | null = null;

async function loadStatus(force = false): Promise<void> {
  abortController?.abort();
  abortController = new AbortController();
  loading.value = true;
  try {
    statusData.value = await fetchExternalStatus(force, abortController.signal);
  } catch (err) {
    if ((err as Error).name !== "AbortError") {
      // Keep previous data if available
    }
  } finally {
    loading.value = false;
  }
}

function togglePopover(provider: "meta" | "genesys" | "aws"): void {
  activePopover.value = activePopover.value === provider ? null : provider;
  expandedComponent.value = null;
}

function toggleComponent(name: string, hasDescription?: boolean): void {
  if (!hasDescription) return;
  expandedComponent.value = expandedComponent.value === name ? null : name;
}

function closePopover(): void {
  activePopover.value = null;
}

function handleClickOutside(event: MouseEvent): void {
  if (rootRef.value && !rootRef.value.contains(event.target as Node)) {
    activePopover.value = null;
  }
}

function formatTime(iso?: string | null): string {
  if (!iso) return "--:--:--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  return d.toLocaleTimeString("es", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
}

const activeSummary = computed<ExternalProviderSummary | null>(() => {
  if (!statusData.value || !activePopover.value) return null;
  if (activePopover.value === "meta") return statusData.value.meta;
  if (activePopover.value === "genesys") return statusData.value.genesys;
  return statusData.value.aws;
});

onMounted(() => {
  void loadStatus(false);
  pollTimer = setInterval(() => {
    void loadStatus(false);
  }, 60_000);
  document.addEventListener("click", handleClickOutside);
});

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer);
  abortController?.abort();
  document.removeEventListener("click", handleClickOutside);
});
</script>

<template>
  <div ref="rootRef" class="ext-status-wrap">
    <div class="ext-status-bar">
      <button
        type="button"
        class="ext-pill"
        :class="{ active: activePopover === 'meta' }"
        title="Ver estado de Meta Business & WhatsApp API"
        @click.stop="togglePopover('meta')"
      >
        <span class="ext-dot" :class="`dot-${statusData?.meta.status ?? 'unknown'}`"></span>
        <span class="ext-name">Meta</span>
        <span class="ext-badge" :class="`badge-${statusData?.meta.status ?? 'unknown'}`">
          {{ statusData?.meta.statusLabel ?? "CARGANDO" }}
        </span>
      </button>

      <span class="ext-sep" aria-hidden="true"></span>

      <button
        type="button"
        class="ext-pill"
        :class="{ active: activePopover === 'genesys' }"
        title="Ver estado de Genesys Cloud"
        @click.stop="togglePopover('genesys')"
      >
        <span class="ext-dot" :class="`dot-${statusData?.genesys.status ?? 'unknown'}`"></span>
        <span class="ext-name">Genesys</span>
        <span class="ext-badge" :class="`badge-${statusData?.genesys.status ?? 'unknown'}`">
          {{ statusData?.genesys.statusLabel ?? "CARGANDO" }}
        </span>
      </button>

      <span class="ext-sep" aria-hidden="true"></span>

      <button
        type="button"
        class="ext-pill"
        :class="{ active: activePopover === 'aws' }"
        title="Ver estado de AWS Health"
        @click.stop="togglePopover('aws')"
      >
        <span class="ext-dot" :class="`dot-${statusData?.aws?.status ?? 'unknown'}`"></span>
        <span class="ext-name">AWS</span>
        <span class="ext-badge" :class="`badge-${statusData?.aws?.status ?? 'unknown'}`">
          {{ statusData?.aws?.statusLabel ?? "CARGANDO" }}
        </span>
      </button>

      <button
        type="button"
        class="ext-refresh"
        :class="{ spinning: loading }"
        :disabled="loading"
        title="Actualizar estado de Meta y Genesys"
        @click.stop="loadStatus(true)"
      >
        <RefreshCw :size="13" />
      </button>
    </div>

    <div v-if="activeSummary" class="ext-popover" role="dialog" :aria-label="activeSummary.name">
      <div class="ext-pop-header">
        <div class="ext-pop-title-row">
          <div class="ext-pop-icon">
            <Globe :size="20" />
          </div>
          <div>
            <h3>{{ activeSummary.name }}</h3>
            <p class="ext-pop-region">
              <span class="ext-region-dot" :class="`dot-${activeSummary.status}`"></span>
              Región: <strong>{{ activeSummary.region }}</strong>
            </p>
          </div>
        </div>
        <button type="button" class="ext-pop-close" title="Cerrar" @click="closePopover">
          <X :size="16" />
        </button>
      </div>

      <div class="ext-pop-banner" :class="`banner-${activeSummary.status}`">
        <CheckCircle2 v-if="activeSummary.status === 'operational'" :size="20" />
        <XCircle v-else-if="activeSummary.status === 'outage'" :size="20" />
        <AlertTriangle v-else :size="20" />
        <div>
          <strong>{{ activeSummary.statusLabel }}</strong>
          <span>{{ activeSummary.description }}</span>
        </div>
      </div>

      <div class="ext-pop-body-grid">
        <div v-if="activeSummary.components.length > 0" class="ext-pop-section">
          <h4>COMPONENTES MONITORIZADOS</h4>
          <ul class="ext-comp-list">
            <li
              v-for="comp in activeSummary.components"
              :key="comp.name"
              class="ext-comp-item"
              :class="{ clickable: !!comp.description, expanded: expandedComponent === comp.name }"
              @click.stop="toggleComponent(comp.name, !!comp.description)"
            >
              <div class="ext-comp-row">
                <span>{{ comp.name }}</span>
                <span class="ext-dot" :class="`dot-${comp.status}`" :title="comp.rawStatus"></span>
              </div>
              <p v-if="comp.description && expandedComponent === comp.name" class="ext-comp-desc">
                {{ comp.description }}
              </p>
            </li>
          </ul>
        </div>

        <div class="ext-pop-section">
          <h4>ÚLTIMO REPORTE REGISTRADO</h4>
          <div v-if="activeSummary.latestReport" class="ext-report-box">
            <p class="ext-report-body">{{ activeSummary.latestReport.body }}</p>
            <div v-if="activeSummary.latestReport.updatedAt" class="ext-report-time">
              <Clock :size="12" />
              Actualizado: {{ formatTime(activeSummary.latestReport.updatedAt) }}
            </div>
          </div>
          <div v-else class="ext-report-box ext-report-empty">
            Sin incidentes recientes reportados.
          </div>
        </div>
      </div>

      <div class="ext-pop-footer">
        <a :href="activeSummary.sourceUrl" target="_blank" rel="noopener noreferrer">
          {{ activeSummary.sourceUrl.replace(/^https?:\/\//, "") }}
          <ExternalLink :size="13" />
        </a>
        <span>Verificado: {{ formatTime(activeSummary.checkedAt) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ext-status-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.ext-status-bar {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.06);
  border: 1px solid rgba(15, 23, 42, 0.1);
}

.ext-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  color: inherit;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.ext-pill:hover,
.ext-pill.active {
  background: rgba(15, 23, 42, 0.08);
  border-color: rgba(15, 23, 42, 0.14);
}

.ext-name {
  font-weight: 700;
}

.ext-dot,
.ext-region-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.dot-operational {
  background: #10b981;
  box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.2);
}

.dot-degraded,
.dot-maintenance {
  background: #f59e0b;
  box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.2);
}

.dot-outage {
  background: #ef4444;
  box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.2);
}

.dot-unknown {
  background: #94a3b8;
}

.ext-badge {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  padding: 2px 7px;
  border-radius: 6px;
  border: 1px solid transparent;
}

.badge-operational {
  background: rgba(16, 185, 129, 0.14);
  color: #047857;
  border-color: rgba(16, 185, 129, 0.35);
}

.badge-degraded,
.badge-maintenance {
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
  border-color: rgba(245, 158, 11, 0.35);
}

.badge-outage {
  background: rgba(239, 68, 68, 0.14);
  color: #b91c1c;
  border-color: rgba(239, 68, 68, 0.35);
}

.badge-unknown {
  background: rgba(148, 163, 184, 0.16);
  color: #475569;
  border-color: rgba(148, 163, 184, 0.3);
}

.ext-sep {
  width: 1px;
  height: 16px;
  background: rgba(15, 23, 42, 0.14);
}

.ext-time {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}

.ext-refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.75;
}

.ext-refresh:hover:not(:disabled) {
  opacity: 1;
  background: rgba(15, 23, 42, 0.08);
}

.ext-refresh.spinning svg {
  animation: ext-spin 0.9s linear infinite;
}

@keyframes ext-spin {
  to {
    transform: rotate(360deg);
  }
}

.ext-popover {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  width: 680px;
  max-width: calc(100vw - 32px);
  background: #ffffff;
  color: #0f172a;
  border-radius: 16px;
  border: 1px solid #e2e8f0;
  box-shadow: 0 20px 45px rgba(15, 23, 42, 0.18);
  padding: 18px;
  z-index: 1200;
}

.ext-pop-body-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  margin-top: 14px;
  align-items: start;
}

@media (max-width: 640px) {
  .ext-pop-body-grid {
    grid-template-columns: 1fr;
  }
}

.ext-pop-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid #f1f5f9;
}

.ext-pop-title-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.ext-pop-icon {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: #eff6ff;
  color: #1d4ed8;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ext-pop-header h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: #0f172a;
}

.ext-pop-region {
  margin: 3px 0 0;
  font-size: 12px;
  color: #64748b;
  display: flex;
  align-items: center;
  gap: 6px;
}

.ext-pop-close {
  border: none;
  background: transparent;
  color: #64748b;
  cursor: pointer;
  padding: 4px;
  border-radius: 8px;
}

.ext-pop-close:hover {
  background: #f1f5f9;
  color: #0f172a;
}

.ext-pop-banner {
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid transparent;
  display: flex;
  align-items: center;
  gap: 12px;
}

.ext-pop-banner strong {
  display: block;
  font-size: 12px;
  letter-spacing: 0.03em;
}

.ext-pop-banner span {
  display: block;
  font-size: 12px;
  opacity: 0.9;
  margin-top: 2px;
}

.banner-operational {
  background: #ecfdf5;
  border-color: #a7f3d0;
  color: #065f46;
}

.banner-degraded,
.banner-maintenance {
  background: #fffbeb;
  border-color: #fde68a;
  color: #92400e;
}

.banner-outage {
  background: #fef2f2;
  border-color: #fecaca;
  color: #991b1b;
}

.banner-unknown {
  background: #f8fafc;
  border-color: #e2e8f0;
  color: #475569;
}

.ext-pop-section {
  margin-top: 0;
}

.ext-pop-section h4 {
  margin: 0 0 8px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: #475569;
}

.ext-comp-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ext-comp-item {
  display: flex;
  flex-direction: column;
  padding: 9px 12px;
  border-radius: 10px;
  background: #f8fafc;
  border: 1px solid #f1f5f9;
  font-size: 13px;
  font-weight: 500;
  color: #1e293b;
}

.ext-comp-item.clickable {
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.ext-comp-item.clickable:hover,
.ext-comp-item.expanded {
  background: #f1f5f9;
  border-color: #cbd5e1;
}

.ext-comp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.ext-comp-desc {
  margin: 7px 0 0;
  padding-top: 7px;
  border-top: 1px solid #e2e8f0;
  font-size: 11.5px;
  line-height: 1.45;
  font-weight: 400;
  color: #475569;
}

.ext-report-box {
  padding: 12px;
  border-radius: 12px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
}

.ext-report-body {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: #334155;
}

.ext-report-empty {
  font-size: 12px;
  color: #64748b;
}

.ext-report-time {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid #e2e8f0;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: #64748b;
}

.ext-pop-footer {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid #f1f5f9;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #64748b;
}

.ext-pop-footer a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #0284c7;
  font-weight: 600;
  text-decoration: none;
}

.ext-pop-footer a:hover {
  text-decoration: underline;
}
</style>
