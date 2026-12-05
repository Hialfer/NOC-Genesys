<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { Activity, AlertTriangle, BookOpen, Bot, ClipboardList, Radio, Search, Server, ShieldCheck, Signal } from "@lucide/vue";
import {
  diagnoseConversation,
  fetchCertificateAuthorities,
  fetchDataActions,
  fetchFlowContainment,
  fetchOrganizationAudit,
  fetchRunbooks,
  fetchTelephonyDiagnostics
} from "../api";
import type {
  AuditQueryResult,
  CertificateAuthority,
  ConversationDiagnosis,
  DataActionsData,
  FlowContainmentSummary,
  MonitoringSnapshot,
  Organization,
  RunbooksData,
  TelephonyDiagnosticsResult
} from "../types";
import { formatTimeSeconds } from "../utils/formatters";
import StatusBadge from "./StatusBadge.vue";
import AlertsTab from "./tabs/AlertsTab.vue";
import AuditTab from "./tabs/AuditTab.vue";
import CertificatesTab from "./tabs/CertificatesTab.vue";
import DiagnosisTab from "./tabs/DiagnosisTab.vue";
import FlowContainmentTab from "./tabs/FlowContainmentTab.vue";
import IntegrationsTab from "./tabs/IntegrationsTab.vue";
import RunbooksTab from "./tabs/RunbooksTab.vue";
import SummaryTab from "./tabs/SummaryTab.vue";
import TelephonyTab from "./tabs/TelephonyTab.vue";

const props = defineProps<{
  organization: Organization;
  snapshot: MonitoringSnapshot | null;
  activeAlerts: MonitoringSnapshot["alerts"];
  loading: boolean;
  refreshTick: number;
  lastRefreshForced?: boolean;
  openAlertsTick?: number;
}>();

const emit = defineEmits<{ acknowledge: [id: string]; refreshNow: [] }>();

const activeTab = ref("Resumen");
const tabs = [
  "Resumen",
  "Telefonía y red",
  "Bots / IVR",
  "APIs e integraciones",
  "Certificados",
  "Auditoría",
  "Diagnóstico",
  "Runbooks",
  "Alertas"
];

const certificates = ref<CertificateAuthority[]>([]);
const certificateLoading = ref(false);
const certificateError = ref("");

const runbooks = ref<RunbooksData | null>(null);
const runbooksLoading = ref(false);
const runbooksError = ref("");

const conversationIdInput = ref("");
const diagnosis = ref<ConversationDiagnosis | null>(null);
const diagnosisLoading = ref(false);
const diagnosisError = ref("");

const dataActions = ref<DataActionsData | null>(null);
const dataActionsLoading = ref(false);
const dataActionsError = ref("");

const flowContainment = ref<FlowContainmentSummary | null>(null);
const flowContainmentLoading = ref(false);
const flowContainmentError = ref("");

const auditData = ref<AuditQueryResult | null>(null);
const auditLoading = ref(false);
const auditError = ref("");
const auditRange = ref<{ startDate: string; endDate: string } | null>(null);

const telephonyDiag = ref<TelephonyDiagnosticsResult | null>(null);
const telephonyDiagLoading = ref(false);
const telephonyDiagError = ref("");
const telephonyWindowHours = ref(2);

const auditCriticalCount = computed(() => {
  if (auditData.value) return auditData.value.criticalSecurityCount;
  return props.snapshot?.recentChanges.filter((item) => item.securityFlag === "Crítica").length ?? 0;
});

let tabController: AbortController | null = null;
let diagnosisController: AbortController | null = null;

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

const formattedUpdatedAt = computed(() =>
  props.snapshot ? formatTimeSeconds(props.snapshot.generatedAt) : "—"
);

async function loadTabData(organizationId: string, tab: string, force = false): Promise<void> {
  tabController?.abort();
  const controller = new AbortController();
  tabController = controller;
  const signal = controller.signal;

  if (tab === "Bots / IVR") {
    flowContainmentLoading.value = true;
    flowContainmentError.value = "";
    try {
      const result = await fetchFlowContainment(organizationId, signal);
      if (!signal.aborted) flowContainment.value = result;
    } catch (error) {
      if (isAbortError(error)) return;
      flowContainment.value = null;
      flowContainmentError.value = error instanceof Error ? error.message : "No se pudieron cargar los datos de contención.";
    } finally {
      if (tabController === controller) flowContainmentLoading.value = false;
    }
  } else if (tab === "APIs e integraciones") {
    dataActionsLoading.value = true;
    dataActionsError.value = "";
    try {
      const result = await fetchDataActions(organizationId, signal);
      if (!signal.aborted) dataActions.value = result;
    } catch (error) {
      if (isAbortError(error)) return;
      dataActions.value = null;
      dataActionsError.value = error instanceof Error ? error.message : "No se pudieron cargar los Data Actions.";
    } finally {
      if (tabController === controller) dataActionsLoading.value = false;
    }
  } else if (tab === "Certificados") {
    certificateLoading.value = true;
    certificateError.value = "";
    try {
      const result = await fetchCertificateAuthorities(organizationId, signal);
      if (!signal.aborted) certificates.value = result;
    } catch (error) {
      if (isAbortError(error)) return;
      certificates.value = [];
      certificateError.value = error instanceof Error ? error.message : "No se pudieron cargar los certificados.";
    } finally {
      if (tabController === controller) certificateLoading.value = false;
    }
  } else if (tab === "Runbooks") {
    runbooksLoading.value = true;
    runbooksError.value = "";
    try {
      const result = await fetchRunbooks(organizationId, signal);
      if (!signal.aborted) runbooks.value = result;
    } catch (error) {
      if (isAbortError(error)) return;
      runbooks.value = null;
      runbooksError.value = error instanceof Error ? error.message : "No se pudieron cargar los runbooks.";
    } finally {
      if (tabController === controller) runbooksLoading.value = false;
    }
  } else if (tab === "Telefonía y red") {
    telephonyDiagLoading.value = true;
    telephonyDiagError.value = "";
    try {
      const result = await fetchTelephonyDiagnostics(
        organizationId,
        { windowHours: telephonyWindowHours.value, force },
        signal
      );
      if (!signal.aborted) telephonyDiag.value = result;
    } catch (error) {
      if (isAbortError(error)) return;
      telephonyDiagError.value =
        error instanceof Error ? error.message : "No se pudieron cargar los diagnósticos avanzados de telefonía.";
    } finally {
      if (tabController === controller) telephonyDiagLoading.value = false;
    }
  } else if (tab === "Auditoría") {
    auditLoading.value = true;
    auditError.value = "";
    try {
      const result = await fetchOrganizationAudit(organizationId, auditRange.value ?? undefined, signal);
      if (!signal.aborted) auditData.value = result;
    } catch (error) {
      if (isAbortError(error)) return;
      auditError.value = error instanceof Error ? error.message : "No se pudo consultar la auditoría.";
    } finally {
      if (tabController === controller) auditLoading.value = false;
    }
  }
}

async function applyAuditFilter(range: { startDate: string; endDate: string }): Promise<void> {
  auditRange.value = range;
  if (!props.organization.id) return;
  await loadTabData(props.organization.id, "Auditoría");
}

async function changeTelephonyWindow(windowHours: number): Promise<void> {
  telephonyWindowHours.value = windowHours;
  if (!props.organization.id) return;
  await loadTabData(props.organization.id, "Telefonía y red");
}

function inspectConversationFromTelephony(conversationId: string): void {
  conversationIdInput.value = conversationId;
  activeTab.value = "Diagnóstico";
  void runDiagnosis();
}

async function runDiagnosis(): Promise<void> {
  const convId = conversationIdInput.value.trim();
  if (!convId) {
    diagnosisError.value = "Ingrese un Conversation ID.";
    return;
  }
  diagnosisController?.abort();
  const controller = new AbortController();
  diagnosisController = controller;
  diagnosisLoading.value = true;
  diagnosisError.value = "";
  diagnosis.value = null;

  try {
    const result = await diagnoseConversation(props.organization.id, convId, controller.signal);
    if (!controller.signal.aborted) diagnosis.value = result;
  } catch (error) {
    if (isAbortError(error)) return;
    diagnosisError.value = error instanceof Error ? error.message : "No se pudo consultar la interacción.";
  } finally {
    if (diagnosisController === controller) diagnosisLoading.value = false;
  }
}

watch(
  () => props.organization.id,
  () => {
    tabController?.abort();
    diagnosisController?.abort();
    certificates.value = [];
    certificateError.value = "";
    runbooks.value = null;
    runbooksError.value = "";
    dataActions.value = null;
    dataActionsError.value = "";
    conversationIdInput.value = "";
    diagnosis.value = null;
    diagnosisError.value = "";
    flowContainment.value = null;
    flowContainmentError.value = "";
    auditData.value = null;
    auditError.value = "";
    auditRange.value = null;
    telephonyDiag.value = null;
    telephonyDiagError.value = "";
    telephonyWindowHours.value = 2;
  }
);

watch(
  () => [props.organization.id, activeTab.value, props.refreshTick] as const,
  ([organizationId, tab]) => {
    if (!organizationId) return;
    void loadTabData(organizationId, tab, Boolean(props.lastRefreshForced));
  },
  { immediate: true }
);

watch(
  () => props.openAlertsTick,
  (tick) => {
    if (tick) activeTab.value = "Alertas";
  }
);

onUnmounted(() => {
  tabController?.abort();
  diagnosisController?.abort();
});
</script>

<template>
  <section class="dashboard">
    <header class="context-header">
      <div class="context-main">
        <div class="breadcrumbs">NOC <span>/</span> CLIENTES <span>/</span> {{ organization.id }}</div>
        <div class="context-title">
          <div>
            <h1>{{ organization.nombre }}</h1>
            <p>
              <span class="context-region"><Signal :size="14" /> {{ organization.region }}</span>
              <span class="context-separator">·</span>{{ organization.ambiente }}
            </p>
          </div>
          <StatusBadge :status="snapshot?.overallStatus ?? 'Sin datos'" />
        </div>
      </div>
      <div class="context-meta">
        <span class="eyebrow">ÚLTIMA ACTUALIZACIÓN</span>
        <strong>{{ formattedUpdatedAt }}</strong>
        <small><span class="live-pulse"></span> {{ loading ? "Actualizando…" : "Monitoreo activo" }}</small>
      </div>
    </header>

    <nav class="tabs" aria-label="Secciones de monitoreo">
      <button v-for="(tab, index) in tabs" :key="tab" :class="{ active: activeTab === tab }" @click="activeTab = tab">
        <component :is="[Activity, Radio, Bot, Server, ShieldCheck, ClipboardList, Search, BookOpen, AlertTriangle][index]" :size="16" />
        {{ tab }}
        <span v-if="tab === 'Alertas' && activeAlerts.length" class="tab-count">{{ activeAlerts.length }}</span>
        <span v-if="tab === 'Auditoría' && auditCriticalCount > 0" class="tab-count tab-count-crit">{{ auditCriticalCount }}</span>
      </button>
    </nav>

    <div v-if="!snapshot" class="dashboard-empty">
      <div class="empty-icon"><Activity :size="24" /></div>
      <strong>{{ loading ? "Consultando Genesys Cloud" : "Esperando datos de monitoreo" }}</strong>
      <span>{{ loading ? "Obteniendo métricas de la organización." : "Selecciona una organización para consultar su tablero." }}</span>
    </div>

    <SummaryTab
      v-else-if="activeTab === 'Resumen'"
      :snapshot="snapshot"
      :active-alerts-count="activeAlerts.length"
      @navigate="activeTab = $event"
    />
    <TelephonyTab
      v-else-if="activeTab === 'Telefonía y red'"
      :snapshot="snapshot"
      :diagnostics="telephonyDiag"
      :loading="telephonyDiagLoading"
      :error="telephonyDiagError"
      :window-hours="telephonyWindowHours"
      @change-window="changeTelephonyWindow"
      @refresh-now="emit('refreshNow')"
      @inspect-conversation="inspectConversationFromTelephony"
    />
    <FlowContainmentTab
      v-else-if="activeTab === 'Bots / IVR'"
      :containment="flowContainment"
      :loading="flowContainmentLoading"
      :error="flowContainmentError"
    />
    <IntegrationsTab
      v-else-if="activeTab === 'APIs e integraciones'"
      :snapshot="snapshot"
      :data-actions="dataActions"
      :loading="dataActionsLoading"
      :error="dataActionsError"
    />
    <CertificatesTab
      v-else-if="activeTab === 'Certificados'"
      :certificates="certificates"
      :loading="certificateLoading"
      :error="certificateError"
    />
    <DiagnosisTab
      v-else-if="activeTab === 'Diagnóstico'"
      v-model:conversation-id="conversationIdInput"
      :diagnosis="diagnosis"
      :loading="diagnosisLoading"
      :error="diagnosisError"
      @diagnose="runDiagnosis"
    />
    <RunbooksTab
      v-else-if="activeTab === 'Runbooks'"
      :runbooks="runbooks"
      :loading="runbooksLoading"
      :error="runbooksError"
    />
    <AuditTab
      v-else-if="activeTab === 'Auditoría'"
      :audit="auditData"
      :fallback-changes="snapshot.recentChanges"
      :fallback-error="snapshot.recentChangesError"
      :loading="auditLoading"
      :error="auditError"
      @filter="applyAuditFilter"
    />
    <AlertsTab
      v-else
      :snapshot="snapshot"
      :active-alerts="activeAlerts"
      @acknowledge="emit('acknowledge', $event)"
      @open-audit="activeTab = 'Auditoría'"
    />
  </section>
</template>
