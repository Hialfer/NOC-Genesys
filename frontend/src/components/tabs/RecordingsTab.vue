<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { AlertTriangle, HardDrive, Play, RefreshCw, Trash2, XCircle } from "@lucide/vue";
import {
  cancelRecordingJobApi,
  createRecordingJobApi,
  executeRecordingJobApi,
  fetchFailedRecordingsApi,
  fetchRecordingJobs,
  fetchStorageUsageApi
} from "../../api";
import type { RecordingJobAction, RecordingJobSummary, StorageUsageSummary } from "../../types";

const props = defineProps<{ organizationId: string }>();

const jobs = ref<RecordingJobSummary[]>([]);
const storage = ref<StorageUsageSummary | null>(null);
const storageLoading = ref(false);
const loading = ref(false);
const submitting = ref(false);
const errorMessage = ref("");
const statusMessage = ref("");

const action = ref<RecordingJobAction>("ARCHIVE");
const startDate = ref(new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
const endDate = ref(new Date().toISOString().slice(0, 10));
const includeScreenRecordings = ref(true);
const queueId = ref("");

const pendingConfirmJob = ref<RecordingJobSummary | null>(null);
const failedDetail = ref<{ jobId: string; data: Record<string, unknown> } | null>(null);
const swalModal = ref<{
  title: string;
  text: string;
  confirmLabel: string;
  danger: boolean;
  onConfirm: () => Promise<void>;
} | null>(null);

let pollTimer: number | null = null;

function schedulePoll(): void {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  const hasActive = jobs.value.some((j) =>
    ["PENDING", "READY", "PROCESSING"].includes(j.state)
  );
  if (hasActive) {
    pollTimer = window.setTimeout(() => {
      void loadJobs(true);
    }, 5000);
  }
}

async function loadJobs(silent = false): Promise<void> {
  if (!props.organizationId) return;
  if (!silent) {
    loading.value = true;
    storageLoading.value = true;
  }
  errorMessage.value = "";
  try {
    const [jobsRes, storageRes] = await Promise.all([
      fetchRecordingJobs(props.organizationId),
      fetchStorageUsageApi(props.organizationId).catch(() => null)
    ]);
    jobs.value = jobsRes;
    if (storageRes) storage.value = storageRes;
    if (pendingConfirmJob.value) {
      const updated = jobs.value.find((j) => j.id === pendingConfirmJob.value?.id);
      if (updated) pendingConfirmJob.value = updated;
    }
    schedulePoll();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : "Error cargando Jobs.";
  } finally {
    if (!silent) {
      loading.value = false;
      storageLoading.value = false;
    }
  }
}

function askCreateJob(): void {
  swalModal.value = {
    title: `¿Crear Job de ${action.value}?`,
    text: `Se preparará un Job de ${action.value} del ${startDate.value} al ${endDate.value}${
      queueId.value.trim() ? ` para la cola ${queueId.value.trim()}` : " (todas las colas)"
    }.`,
    confirmLabel: "Sí, crear y preparar",
    danger: action.value === "DELETE",
    onConfirm: handleCreateJob
  };
}

function askExecuteJob(job: RecordingJobSummary): void {
  const isDelete = job.action === "DELETE";
  swalModal.value = {
    title: `¿Ejecutar Job ${job.action}?`,
    text: `Se procesarán ${job.totalRecordings ?? 0} grabaciones del Job ${job.id}.${
      isDelete ? " Esta acción es permanente." : ""
    }`,
    confirmLabel: isDelete ? "Sí, eliminar permanentemente" : "Sí, ejecutar ahora",
    danger: isDelete,
    onConfirm: () => handleExecute(job)
  };
}

async function confirmSwal(): Promise<void> {
  if (!swalModal.value) return;
  const fn = swalModal.value.onConfirm;
  swalModal.value = null;
  await fn();
}

async function handleCreateJob(): Promise<void> {
  submitting.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const created = await createRecordingJobApi(props.organizationId, {
      action: action.value,
      startDate: startDate.value,
      endDate: endDate.value,
      includeScreenRecordings: includeScreenRecordings.value,
      queueId: queueId.value.trim() || undefined
    });
    pendingConfirmJob.value = created;
    statusMessage.value = `Job ${created.id} creado en estado ${created.state}. Esperando estado READY…`;
    await loadJobs(true);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : "Error creando Job.";
  } finally {
    submitting.value = false;
  }
}

async function handleExecute(job: RecordingJobSummary): Promise<void> {
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const updated = await executeRecordingJobApi(props.organizationId, job.id);
    if (pendingConfirmJob.value?.id === job.id) {
      pendingConfirmJob.value = null;
    }
    statusMessage.value = `Job ${updated.id} iniciado (${updated.state}). Monitoreando progreso…`;
    await loadJobs(true);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : "Error ejecutando Job.";
  }
}

async function handleCancel(job: RecordingJobSummary): Promise<void> {
  errorMessage.value = "";
  try {
    await cancelRecordingJobApi(props.organizationId, job.id);
    if (pendingConfirmJob.value?.id === job.id) {
      pendingConfirmJob.value = null;
    }
    statusMessage.value = `Job ${job.id} cancelado.`;
    await loadJobs(true);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : "Error cancelando Job.";
  }
}

async function handleViewFailed(jobId: string): Promise<void> {
  errorMessage.value = "";
  try {
    const data = await fetchFailedRecordingsApi(props.organizationId, jobId);
    failedDetail.value = { jobId, data };
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : "Error consultando fallidas.";
  }
}

watch(
  () => props.organizationId,
  () => {
    pendingConfirmJob.value = null;
    failedDetail.value = null;
    void loadJobs();
  }
);

onMounted(() => {
  void loadJobs();
});

onUnmounted(() => {
  if (pollTimer !== null) window.clearTimeout(pollTimer);
});
</script>

<template>
  <div class="rec-tab">
    <section class="panel">
      <div class="panel-heading">
        <div>
          <span class="eyebrow">CUOTA Y CAPACIDAD · GENESYS CLOUD</span>
          <h3>Storage</h3>
        </div>
        <div v-if="storage" class="rec-storage-badges">
          <span class="pill">{{ storage.startDate }} → {{ storage.endDate }}</span>
          <span v-if="storage.reportStatus" class="pill">{{ storage.reportStatus }}</span>
        </div>
      </div>

      <div v-if="storageLoading && !storage" class="rec-storage-skeleton" aria-busy="true">
        <div class="skel-line skel-lg"></div>
        <div class="skel-line skel-sm"></div>
        <div class="skel-bar"></div>
      </div>
      <div v-else-if="storage && storage.available" class="rec-storage-card">
        <div class="rec-storage-hero">
          <strong>{{ storage.usedGb }} GB</strong>
          <span v-if="storage.limitGb">de {{ storage.limitGb }} GB</span>
          <span v-else-if="storage.totalRecordings !== undefined">
            {{ storage.totalRecordings }} grabaciones activas ({{ storage.totalConversations }} conv.)
          </span>
        </div>
        <div v-if="storage.byMedia && Object.keys(storage.byMedia).length" class="rec-storage-pill-wrap">
          <span v-for="(info, media) in storage.byMedia" :key="media" class="rec-storage-pill">
            {{ media }}: {{ info.count }} ({{ info.mb }} MB)
          </span>
        </div>
        <div v-if="storage.percentUsed !== null" class="rec-storage-bar">
          <div
            class="rec-storage-fill"
            :class="{
              'fill-warn': storage.percentUsed >= 80 && storage.percentUsed < 90,
              'fill-crit': storage.percentUsed >= 90
            }"
            :style="{ width: `${storage.percentUsed}%` }"
          ></div>
        </div>
        <div v-if="storage.percentUsed !== null" class="rec-storage-pill-wrap">
          <span
            class="rec-storage-pill"
            :class="{
              'pill-warn': storage.percentUsed >= 80 && storage.percentUsed < 90,
              'pill-crit': storage.percentUsed >= 90
            }"
          >
            {{ storage.percentUsed }}% usado
          </span>
        </div>
        <div v-if="storage.percentUsed !== null && storage.percentUsed >= 90" class="rec-warn" role="alert">
          <AlertTriangle :size="16" />
          <span><strong>Alerta Crítica ({{ storage.percentUsed }}%):</strong> Riesgo inminente de sobreuso. Ejecuta un Job de ARCHIVE o DELETE.</span>
        </div>
        <div v-else-if="storage.percentUsed !== null && storage.percentUsed >= 80" class="rec-warn-amber" role="status">
          <AlertTriangle :size="16" />
          <span><strong>Aviso Preventivo ({{ storage.percentUsed }}%):</strong> El storage supera el 80%. Planifica un archivado pronto.</span>
        </div>
      </div>
      <div v-else class="table-message">{{ storage?.message ?? "Consultando uso de storage…" }}</div>
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div>
          <span class="eyebrow">STORAGE · GENESYS CLOUD RECORDING BULK JOBS</span>
          <h3>Gestión masiva de grabaciones</h3>
        </div>
        <button class="btn" :disabled="loading" @click="loadJobs()">
          <RefreshCw :size="14" /> Actualizar
        </button>
      </div>

      <div class="rec-form-grid">
        <label class="rec-field">
          <span>Acción</span>
          <select v-model="action">
            <option value="ARCHIVE">ARCHIVE (Archivar)</option>
            <option value="EXPORT">EXPORT (Exportar)</option>
            <option value="DELETE">DELETE (Eliminación permanente)</option>
          </select>
        </label>

        <label class="rec-field">
          <span>Fecha inicio</span>
          <input v-model="startDate" type="date" />
        </label>

        <label class="rec-field">
          <span>Fecha fin</span>
          <input v-model="endDate" type="date" />
        </label>

        <label class="rec-field">
          <span>Queue ID (opcional)</span>
          <input v-model="queueId" type="text" placeholder="Todas las colas" />
        </label>

        <label class="rec-check">
          <input v-model="includeScreenRecordings" type="checkbox" />
          <span>Incluir grabaciones de pantalla</span>
        </label>

        <div class="rec-submit">
          <button class="btn btn-primary" :disabled="submitting" @click="askCreateJob">
            <HardDrive :size="15" /> {{ submitting ? "Creando…" : "Crear y preparar Job" }}
          </button>
        </div>
      </div>

      <div v-if="action === 'DELETE'" class="rec-warn" role="alert">
        <AlertTriangle :size="16" />
        <span><strong>DELETE</strong> elimina grabaciones de forma permanente. Valida primero un rango pequeño.</span>
      </div>

      <div v-if="pendingConfirmJob" class="rec-confirm-box">
        <div>
          <strong>Job {{ pendingConfirmJob.id }} · Estado: {{ pendingConfirmJob.state }}</strong>
          <p v-if="pendingConfirmJob.state === 'READY'">
            Grabaciones encontradas: <strong>{{ pendingConfirmJob.totalRecordings ?? 0 }}</strong>.
            ¿Confirmas ejecutar <strong>{{ pendingConfirmJob.action }}</strong>?
          </p>
          <p v-else>Genesys está preparando el Job. Se actualizará automáticamente…</p>
        </div>
        <div class="rec-confirm-actions">
          <button
            v-if="pendingConfirmJob.state === 'READY' && (pendingConfirmJob.totalRecordings ?? 0) > 0"
            class="btn btn-primary"
            @click="handleExecute(pendingConfirmJob)"
          >
            <Play :size="14" /> Confirmar y Ejecutar
          </button>
          <button class="btn" @click="handleCancel(pendingConfirmJob)">
            <XCircle :size="14" /> Cancelar Job
          </button>
        </div>
      </div>

      <p v-if="statusMessage" class="rec-status">{{ statusMessage }}</p>
      <p v-if="errorMessage" class="rec-error">{{ errorMessage }}</p>
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div>
          <span class="eyebrow">HISTORIAL Y MONITOREO</span>
          <h3>Jobs de grabaciones ({{ jobs.length }})</h3>
        </div>
      </div>

      <div v-if="loading && !jobs.length" class="table-message">Consultando Jobs…</div>
      <div v-else-if="!jobs.length" class="table-message">No se encontraron Jobs en esta organización.</div>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Job ID</th>
              <th>Acción</th>
              <th>Estado</th>
              <th>Total</th>
              <th>Procesadas</th>
              <th>Omitidas</th>
              <th>Fallidas</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="job in jobs" :key="job.id">
              <td class="monospace">{{ job.id }}</td>
              <td>{{ job.action }}</td>
              <td><span class="pill">{{ job.state }}</span></td>
              <td class="monospace">{{ job.totalRecordings ?? "—" }}</td>
              <td class="monospace">{{ job.totalProcessedRecordings ?? "—" }}</td>
              <td class="monospace">{{ job.totalSkippedRecordings ?? "—" }}</td>
              <td class="monospace">{{ job.totalFailedRecordings ?? "—" }}</td>
              <td class="rec-row-actions">
                <button
                  v-if="job.state === 'READY'"
                  class="btn btn-primary"
                  @click="askExecuteJob(job)"
                >
                  <Play :size="13" /> Ejecutar
                </button>
                <button
                  v-if="['READY', 'PROCESSING', 'PENDING'].includes(job.state)"
                  class="btn"
                  @click="handleCancel(job)"
                >
                  <Trash2 :size="13" /> Cancelar
                </button>
                <button
                  v-if="(job.totalFailedRecordings ?? 0) > 0"
                  class="btn"
                  @click="handleViewFailed(job.id)"
                >
                  Ver fallidas
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="failedDetail" class="panel">
      <div class="panel-heading">
        <div>
          <span class="eyebrow">SOPORTE GENESYS</span>
          <h3>Grabaciones fallidas · {{ failedDetail.jobId }}</h3>
        </div>
        <button class="btn" @click="failedDetail = null">Cerrar</button>
      </div>
      <pre class="rec-json">{{ JSON.stringify(failedDetail.data, null, 2) }}</pre>
    </section>

    <div v-if="swalModal" class="swal-backdrop" role="dialog" aria-modal="true">
      <div class="swal-card">
        <div class="swal-icon" :class="{ 'swal-icon-danger': swalModal.danger }">
          <AlertTriangle :size="28" />
        </div>
        <h4>{{ swalModal.title }}</h4>
        <p>{{ swalModal.text }}</p>
        <div class="swal-actions">
          <button class="btn" @click="swalModal = null">Cancelar</button>
          <button
            class="btn"
            :class="swalModal.danger ? 'swal-btn-danger' : 'btn-primary'"
            @click="confirmSwal"
          >
            {{ swalModal.confirmLabel }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rec-tab {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.rec-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  align-items: end;
}
.rec-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
}
.rec-field input,
.rec-field select {
  height: 38px;
  padding: 0 10px;
  border-radius: 10px;
}
.rec-check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text);
  height: 38px;
}
.rec-submit {
  display: flex;
  justify-content: flex-end;
}
.rec-warn {
  margin-top: 12px;
  padding: 10px 14px;
  border-radius: 10px;
  background: #fef2f2;
  color: #b91c1c;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.rec-confirm-box {
  margin-top: 14px;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--panel-soft);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.rec-confirm-box p {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--muted);
}
.rec-confirm-actions,
.rec-row-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.rec-status {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--brand-blue);
  font-weight: 600;
}
.rec-error {
  margin: 10px 0 0;
  font-size: 13px;
  color: #dc2626;
  font-weight: 600;
}
.rec-json {
  margin: 0;
  padding: 12px;
  border-radius: 10px;
  background: var(--panel-soft);
  font-size: 12px;
  overflow-x: auto;
  max-height: 320px;
}
.swal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  backdrop-filter: blur(4px);
  display: grid;
  place-items: center;
  z-index: 1000;
  padding: 16px;
}
.swal-card {
  width: 100%;
  max-width: 420px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 20px;
  box-shadow: 0 20px 50px rgba(15, 23, 42, 0.22);
  padding: 26px 24px 22px;
  text-align: center;
}
.swal-icon {
  width: 56px;
  height: 56px;
  margin: 0 auto 14px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: #eff6ff;
  color: var(--brand-blue);
}
.swal-icon-danger {
  background: #fef2f2;
  color: #dc2626;
}
.swal-card h4 {
  margin: 0 0 8px;
  font-size: 18px;
  font-weight: 700;
  color: var(--text);
}
.swal-card p {
  margin: 0 0 20px;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--muted);
}
.swal-actions {
  display: flex;
  justify-content: center;
  gap: 10px;
}
.swal-btn-danger {
  background: #dc2626;
  color: #ffffff;
  border: none;
}
.rec-period-select {
  height: 36px;
  padding: 0 12px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 600;
}
.rec-storage-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.rec-storage-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 6px 0 2px;
}
.rec-storage-hero strong {
  font-size: 28px;
  font-weight: 800;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.rec-storage-hero span {
  font-size: 13px;
  color: var(--muted);
}
.rec-storage-pill-wrap {
  display: flex;
  justify-content: center;
}
.rec-storage-pill {
  padding: 4px 14px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  background: #eff6ff;
  color: var(--brand-blue);
}
.rec-storage-pill.pill-warn {
  background: #fffbeb;
  color: #b45309;
}
.rec-storage-pill.pill-crit {
  background: #fef2f2;
  color: #dc2626;
}
.rec-storage-badges {
  display: flex;
  gap: 8px;
  align-items: center;
}
.rec-storage-filter {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: end;
  margin-bottom: 14px;
}
.rec-storage-meta {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 14px;
  color: var(--muted);
}
.rec-storage-meta strong {
  font-size: 20px;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.rec-storage-bar {
  height: 10px;
  border-radius: 999px;
  background: var(--panel-soft);
  overflow: hidden;
  box-shadow: var(--neu-inset);
}
.rec-storage-fill {
  height: 100%;
  background: var(--brand-blue);
  border-radius: 999px;
  transition: width 300ms ease-out;
}
.rec-storage-fill.fill-warn {
  background: #d97706;
}
.rec-storage-fill.fill-crit {
  background: #dc2626;
}
.rec-warn-amber {
  padding: 10px 14px;
  border-radius: 10px;
  background: #fffbeb;
  color: #b45309;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
</style>
