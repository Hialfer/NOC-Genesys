<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Info,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X
} from "@lucide/vue";
import {
  cancelScheduleAutomationJob,
  createSchedule,
  createScheduleAutomationJob,
  deleteSchedule,
  fetchSchedulesOverview,
  updateSchedule,
  updateScheduleGroup,
  type GenesysSchedule,
  type GenesysScheduleGroup,
  type SchedulesOverviewResult
} from "../../api";

const props = defineProps<{
  organizationId: string;
}>();

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref("");
const actionFeedback = ref("");
const overview = ref<SchedulesOverviewResult | null>(null);
const search = ref("");
const subTab = ref<"groups" | "schedules" | "queues" | "automations">("groups");

let controller: AbortController | null = null;

async function loadData(): Promise<void> {
  if (!props.organizationId) return;
  controller?.abort();
  controller = new AbortController();
  loading.value = true;
  errorMessage.value = "";
  try {
    overview.value = await fetchSchedulesOverview(props.organizationId, controller.signal);
    if (editingGroup.value && overview.value?.scheduleGroups) {
      const fresh = overview.value.scheduleGroups.find((g) => g.id === editingGroup.value!.id);
      if (fresh) {
        openEditGroup(fresh, groupEditorTab.value);
      }
    }
  } catch (err) {
    if ((err as Error).name !== "AbortError") {
      errorMessage.value = err instanceof Error ? err.message : "Error al consultar horarios";
    }
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.organizationId,
  () => {
    editingGroup.value = null;
    void loadData();
  }
);

onMounted(() => {
  void loadData();
});

onUnmounted(() => {
  controller?.abort();
});

const query = computed(() => search.value.trim().toLowerCase());

const filteredGroups = computed(() => {
  const list = overview.value?.scheduleGroups ?? [];
  if (!query.value) return list;
  return list.filter((g) => g.name.toLowerCase().includes(query.value));
});

const filteredSchedules = computed(() => {
  const list = overview.value?.schedules ?? [];
  if (!query.value) return list;
  return list.filter((s) => s.name.toLowerCase().includes(query.value));
});

const filteredQueues = computed(() => {
  const list = overview.value?.queues ?? [];
  if (!query.value) return list;
  return list.filter((q) => q.name.toLowerCase().includes(query.value));
});

const pendingAutomationsCount = computed(
  () => (overview.value?.automations ?? []).filter((a) => a.status === "pending").length
);

const scheduleById = computed(() => {
  const map = new Map<string, GenesysSchedule>();
  for (const s of overview.value?.schedules ?? []) {
    map.set(s.id, s);
  }
  return map;
});

// Operating Schedule Group Editor (Overview / Schedules / Calendar)
const editingGroup = ref<GenesysScheduleGroup | null>(null);
const groupEditorTab = ref<"overview" | "schedules" | "calendar">("overview");
const groupForm = ref({
  name: "",
  timeZone: "",
  description: "",
  openIds: [] as string[],
  closedIds: [] as string[],
  holidayIds: [] as string[]
});

function openEditGroup(
  g: GenesysScheduleGroup,
  initialTab: "overview" | "schedules" | "calendar" = "overview"
): void {
  editingGroup.value = g;
  groupEditorTab.value = initialTab;
  groupForm.value = {
    name: g.name,
    timeZone: g.timeZone,
    description: g.description ?? "",
    openIds: (g.openSchedules ?? []).map((s) => s.id),
    closedIds: (g.closedSchedules ?? []).map((s) => s.id),
    holidayIds: (g.holidaySchedules ?? []).map((s) => s.id)
  };
}

function closeGroupEditor(): void {
  editingGroup.value = null;
}

function addScheduleToGroup(bucket: "openIds" | "closedIds" | "holidayIds", event: Event): void {
  const select = event.target as HTMLSelectElement;
  const id = select.value;
  if (!id) return;
  if (!groupForm.value[bucket].includes(id)) {
    groupForm.value[bucket].push(id);
  }
  select.value = "";
}

function removeScheduleFromGroup(bucket: "openIds" | "closedIds" | "holidayIds", id: string): void {
  groupForm.value[bucket] = groupForm.value[bucket].filter((item) => item !== id);
}

function resolveScheduleName(id: string): string {
  return scheduleById.value.get(id)?.name ?? id;
}

const groupNowParts = computed(() => {
  const tz = groupForm.value.timeZone || "UTC";
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hour12: false
    }).formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const isoDate = `${get("year")}-${get("month")}-${get("day")}`;
    const hour = Number(get("hour")) % 24;
    const minute = Number(get("minute"));
    const dayMap: Record<string, string> = { Sun: "SU", Mon: "MO", Tue: "TU", Wed: "WE", Thu: "TH", Fri: "FR", Sat: "SA" };
    const dayCode = dayMap[get("weekday")] ?? "MO";
    return { isoDate, hour, minute, dayCode, decimalHour: hour + minute / 60 };
  } catch {
    const now = new Date();
    return {
      isoDate: now.toISOString().slice(0, 10),
      hour: now.getHours(),
      minute: now.getMinutes(),
      dayCode: "MO",
      decimalHour: now.getHours() + now.getMinutes() / 60
    };
  }
});

const currentTimeLineTopPx = computed(() => {
  const h = groupNowParts.value.decimalHour;
  if (h < 6 || h > 22) return null;
  return (h - 6) * 34;
});

const groupCurrentStatus = computed(() => {
  const { isoDate, dayCode, decimalHour } = groupNowParts.value;
  const isNowInSchedule = (id: string) => {
    const s = scheduleById.value.get(id);
    if (!s || !scheduleAppliesToDay(s, isoDate, dayCode)) return false;
    const [sh = 0, sm = 0] = s.start.slice(11, 16).split(":").map(Number);
    const [eh = 24, em = 0] = s.end.slice(11, 16).split(":").map(Number);
    const startH = sh + sm / 60;
    const endH = eh + em / 60;
    return decimalHour >= startH && decimalHour <= endH;
  };

  const activeHoliday = groupForm.value.holidayIds.find(isNowInSchedule);
  if (activeHoliday) {
    return {
      open: false,
      message: `CERRADO por feriado (${resolveScheduleName(activeHoliday)}). Afecta la entrada de interacciones.`
    };
  }
  const activeClosed = groupForm.value.closedIds.find(isNowInSchedule);
  if (activeClosed) {
    return {
      open: false,
      message: `CERRADO por horario (${resolveScheduleName(activeClosed)}). Afecta la entrada de interacciones.`
    };
  }
  const activeOpen = groupForm.value.openIds.find(isNowInSchedule);
  if (activeOpen) {
    return {
      open: true,
      message: `Este Schedule Group se encuentra actualmente ABIERTO (${resolveScheduleName(activeOpen)}).`
    };
  }
  return {
    open: false,
    message: "CERRADO (fuera de horario de apertura). Afecta la entrada de interacciones."
  };
});

const groupLocalTimeText = computed(() => {
  if (!groupForm.value.timeZone) return "";
  try {
    return new Intl.DateTimeFormat("es", {
      timeZone: groupForm.value.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: true
    }).format(new Date());
  } catch {
    return "";
  }
});

async function saveGroup(): Promise<void> {
  if (!editingGroup.value) return;
  saving.value = true;
  errorMessage.value = "";
  actionFeedback.value = "";
  try {
    await updateScheduleGroup(props.organizationId, editingGroup.value.id, {
      name: groupForm.value.name,
      timeZone: groupForm.value.timeZone,
      description: groupForm.value.description,
      openSchedules: groupForm.value.openIds.map((id) => ({ id })),
      closedSchedules: groupForm.value.closedIds.map((id) => ({ id })),
      holidaySchedules: groupForm.value.holidayIds.map((id) => ({ id })),
      version: editingGroup.value.version
    });
    actionFeedback.value = `Schedule Group "${groupForm.value.name}" actualizado en Genesys Cloud.`;
    await loadData();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : "No se pudo actualizar el Schedule Group";
  } finally {
    saving.value = false;
  }
}

// Calendar for Schedule Group (Week / 10 Days / Month)
const weekOffset = ref(0);
const calendarMode = ref<"week" | "10days" | "month">("week");
const calendarHours = Array.from({ length: 16 }, (_, i) => i + 6); // 06:00 - 21:00

const calendarDays = computed(() => {
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const dayNames = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  const dayCodes = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const count = calendarMode.value === "10days" ? 10 : calendarMode.value === "month" ? 35 : 7;

  const start = new Date(now);
  if (calendarMode.value === "month") {
    start.setMonth(now.getMonth() + weekOffset.value, 1);
    start.setDate(start.getDate() - start.getDay());
  } else {
    start.setDate(now.getDate() - now.getDay() + weekOffset.value * (calendarMode.value === "10days" ? 10 : 7));
  }

  const days: Array<{ label: string; isoDate: string; dayCode: string; isToday: boolean }> = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const isoDate = d.toISOString().slice(0, 10);
    days.push({
      label: `${dayNames[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}`,
      isoDate,
      dayCode: dayCodes[d.getDay()] ?? "MO",
      isToday: isoDate === todayIso
    });
  }
  return days;
});

const weekRangeLabel = computed(() => {
  const first = calendarDays.value[0]?.isoDate ?? "";
  const last = calendarDays.value[calendarDays.value.length - 1]?.isoDate ?? "";
  return `${first} — ${last}`;
});

function formatHourLabel(h: number): string {
  const suffix = h >= 12 ? "PM" : "AM";
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}:00 ${suffix}`;
}

function getTimedEvents(isoDate: string, dayCode: string) {
  const events: Array<{
    id: string;
    name: string;
    time: string;
    kind: "open" | "closed" | "holiday";
    topPx: number;
    heightPx: number;
  }> = [];
  const pushBucket = (ids: string[], kind: "open" | "closed" | "holiday") => {
    for (const id of ids) {
      const s = scheduleById.value.get(id);
      if (!s || !scheduleAppliesToDay(s, isoDate, dayCode)) continue;
      const [sh = 8, sm = 0] = s.start.slice(11, 16).split(":").map(Number);
      const [eh = 17, em = 0] = s.end.slice(11, 16).split(":").map(Number);
      const startH = Math.max(6, sh + sm / 60);
      const endH = Math.min(22, Math.max(startH + 0.75, eh + em / 60));
      events.push({
        id: s.id,
        name: s.name,
        time: `${s.start.slice(11, 16)} - ${s.end.slice(11, 16)}`,
        kind,
        topPx: (startH - 6) * 34,
        heightPx: Math.max(26, (endH - startH) * 34)
      });
    }
  };
  pushBucket(groupForm.value.openIds, "open");
  pushBucket(groupForm.value.closedIds, "closed");
  pushBucket(groupForm.value.holidayIds, "holiday");
  return events;
}

function scheduleAppliesToDay(s: GenesysSchedule, isoDate: string, dayCode: string): boolean {
  const rrule = (s.rrule ?? "").toUpperCase();
  if (rrule.includes("FREQ=WEEKLY")) {
    const match = rrule.match(/BYDAY=([A-Z,]+)/);
    if (match?.[1]) {
      return match[1].split(",").includes(dayCode);
    }
    return true;
  }
  if (rrule.includes("FREQ=DAILY")) return true;
  if (rrule.includes("FREQ=YEARLY")) {
    return s.start.slice(5, 10) === isoDate.slice(5, 10);
  }
  return s.start.slice(0, 10) <= isoDate && s.end.slice(0, 10) >= isoDate;
}

function getDayEvents(isoDate: string, dayCode: string) {
  const events: Array<{ id: string; name: string; time: string; kind: "open" | "closed" | "holiday" }> = [];
  const pushBucket = (ids: string[], kind: "open" | "closed" | "holiday") => {
    for (const id of ids) {
      const s = scheduleById.value.get(id);
      if (!s) continue;
      if (scheduleAppliesToDay(s, isoDate, dayCode)) {
        events.push({
          id: s.id,
          name: s.name,
          time: `${s.start.slice(11, 16)} - ${s.end.slice(11, 16)}`,
          kind
        });
      }
    }
  };
  pushBucket(groupForm.value.openIds, "open");
  pushBucket(groupForm.value.closedIds, "closed");
  pushBucket(groupForm.value.holidayIds, "holiday");
  return events;
}

// Individual Schedule Modal (Create / Edit / Delete)
const showScheduleModal = ref(false);
const editingSchedule = ref<GenesysSchedule | null>(null);
const scheduleForm = ref({
  name: "",
  start: "",
  end: "",
  rrule: "",
  description: ""
});

function openCreateSchedule(): void {
  editingSchedule.value = null;
  const now = new Date();
  const startIso = `${now.toISOString().slice(0, 10)}T08:00:00.000`;
  const endIso = `${now.toISOString().slice(0, 10)}T17:00:00.000`;
  scheduleForm.value = {
    name: "",
    start: startIso,
    end: endIso,
    rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
    description: ""
  };
  showScheduleModal.value = true;
}

function openEditSchedule(s: GenesysSchedule): void {
  editingSchedule.value = s;
  scheduleForm.value = {
    name: s.name,
    start: s.start,
    end: s.end,
    rrule: s.rrule ?? "",
    description: s.description ?? ""
  };
  showScheduleModal.value = true;
}

function openEditScheduleById(id: string): void {
  const s = scheduleById.value.get(id);
  if (s) openEditSchedule(s);
}

async function saveSchedule(): Promise<void> {
  saving.value = true;
  errorMessage.value = "";
  actionFeedback.value = "";
  try {
    if (editingSchedule.value) {
      await updateSchedule(props.organizationId, editingSchedule.value.id, {
        ...scheduleForm.value,
        version: editingSchedule.value.version
      });
      actionFeedback.value = `Horario "${scheduleForm.value.name}" actualizado en Genesys Cloud.`;
    } else {
      await createSchedule(props.organizationId, scheduleForm.value);
      actionFeedback.value = `Horario "${scheduleForm.value.name}" creado en Genesys Cloud.`;
    }
    showScheduleModal.value = false;
    await loadData();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : "No se pudo guardar el horario";
  } finally {
    saving.value = false;
  }
}

async function removeSchedule(s: GenesysSchedule): Promise<void> {
  if (!confirm(`¿Eliminar el horario "${s.name}" de Genesys Cloud?`)) return;
  saving.value = true;
  errorMessage.value = "";
  actionFeedback.value = "";
  try {
    await deleteSchedule(props.organizationId, s.id);
    actionFeedback.value = `Horario "${s.name}" eliminado de Genesys Cloud.`;
    showScheduleModal.value = false;
    await loadData();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : "No se pudo eliminar el horario";
  } finally {
    saving.value = false;
  }
}

// Automation form
const autoForm = ref({
  scheduleId: "",
  runAt: "",
  newStart: "",
  newEnd: "",
  description: ""
});

async function submitAutomation(): Promise<void> {
  const target = (overview.value?.schedules ?? []).find((s) => s.id === autoForm.value.scheduleId);
  if (!target) {
    errorMessage.value = "Selecciona un Schedule válido para programar.";
    return;
  }
  saving.value = true;
  errorMessage.value = "";
  actionFeedback.value = "";
  try {
    await createScheduleAutomationJob({
      organizationId: props.organizationId,
      targetType: "schedule",
      targetId: target.id,
      targetName: target.name,
      runAt: autoForm.value.runAt,
      description: autoForm.value.description || `Actualización automática de ${target.name}`,
      payload: {
        name: target.name,
        start: autoForm.value.newStart || target.start,
        end: autoForm.value.newEnd || target.end,
        rrule: target.rrule ?? "",
        description: target.description ?? "",
        version: target.version
      }
    });
    actionFeedback.value = `Automatización programada para "${target.name}".`;
    autoForm.value = { scheduleId: "", runAt: "", newStart: "", newEnd: "", description: "" };
    await loadData();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : "No se pudo programar la automatización";
  } finally {
    saving.value = false;
  }
}

async function cancelAutomation(jobId: string): Promise<void> {
  await cancelScheduleAutomationJob(jobId);
  await loadData();
}
</script>

<template>
  <div class="sched-wrap">
    <!-- OPERATING SCHEDULE GROUP DETAIL VIEW -->
    <template v-if="editingGroup">
      <div class="sched-header">
        <div>
          <button type="button" class="btn-back" @click="closeGroupEditor">
            <ArrowLeft :size="15" /> Operating Schedules / Schedule Groups
          </button>
          <h2>Operating Schedule Group: {{ groupForm.name }}</h2>
        </div>
        <div class="sched-actions">
          <button type="button" class="btn-secondary" @click="openCreateSchedule">
            <Plus :size="15" /> Nuevo Schedule
          </button>
          <button type="button" class="btn-primary" :disabled="saving" @click="saveGroup">
            Guardar cambios
          </button>
        </div>
      </div>

      <div class="info-banner" :class="{ 'info-closed': !groupCurrentStatus.open }">
        <Info :size="16" />
        <span>
          La hora en <strong>{{ groupForm.timeZone }}</strong> es <strong>{{ groupLocalTimeText || "--:--" }}</strong>.
          {{ groupCurrentStatus.message }}
        </span>
      </div>

      <div v-if="errorMessage" class="msg-error">{{ errorMessage }}</div>
      <div v-if="actionFeedback" class="msg-ok">{{ actionFeedback }}</div>

      <div class="genesys-tabs">
        <button :class="{ active: groupEditorTab === 'overview' }" @click="groupEditorTab = 'overview'">
          <Info :size="14" /> Overview
        </button>
        <button :class="{ active: groupEditorTab === 'schedules' }" @click="groupEditorTab = 'schedules'">
          <Clock :size="14" /> Schedules
        </button>
        <button :class="{ active: groupEditorTab === 'calendar' }" @click="groupEditorTab = 'calendar'">
          <Calendar :size="14" /> Calendar
        </button>
      </div>

      <!-- OVERVIEW -->
      <div v-if="groupEditorTab === 'overview'" class="overview-grid">
        <div class="table-card">
          <h3>Basic information</h3>
          <div class="form-grid">
            <label>Name * <input v-model="groupForm.name" type="text" /></label>
            <label>Time zone * <input v-model="groupForm.timeZone" type="text" /></label>
            <label>Description <input v-model="groupForm.description" type="text" /></label>
          </div>
        </div>
        <div class="table-card">
          <h3>Usages & Summary</h3>
          <div class="usage-list">
            <div class="usage-row">
              <span>Open Schedules asignados</span>
              <strong>{{ groupForm.openIds.length }}</strong>
            </div>
            <div class="usage-row">
              <span>Closed Schedules asignados</span>
              <strong>{{ groupForm.closedIds.length }}</strong>
            </div>
            <div class="usage-row">
              <span>Holiday Schedules asignados</span>
              <strong>{{ groupForm.holidayIds.length }}</strong>
            </div>
          </div>
        </div>
      </div>

      <!-- SCHEDULES (3 COLUMNS) -->
      <div v-if="groupEditorTab === 'schedules'" class="group-cols">
        <div class="table-card">
          <h3>Open Schedules</h3>
          <select class="add-select" @change="addScheduleToGroup('openIds', $event)">
            <option value="">+ Agregar schedule existente...</option>
            <option v-for="s in overview?.schedules" :key="s.id" :value="s.id">{{ s.name }}</option>
          </select>
          <div v-if="groupForm.openIds.length === 0" class="empty-box">No open schedules assigned</div>
          <ul v-else class="assigned-list">
            <li v-for="id in groupForm.openIds" :key="id" class="assigned-item">
              <button type="button" class="link-btn" @click="openEditScheduleById(id)">
                {{ resolveScheduleName(id) }}
              </button>
              <button type="button" class="remove-btn" title="Quitar" @click="removeScheduleFromGroup('openIds', id)">
                <X :size="14" />
              </button>
            </li>
          </ul>
        </div>

        <div class="table-card">
          <h3>Closed Schedules</h3>
          <select class="add-select" @change="addScheduleToGroup('closedIds', $event)">
            <option value="">+ Agregar schedule existente...</option>
            <option v-for="s in overview?.schedules" :key="s.id" :value="s.id">{{ s.name }}</option>
          </select>
          <div v-if="groupForm.closedIds.length === 0" class="empty-box">No closed schedules assigned</div>
          <ul v-else class="assigned-list">
            <li v-for="id in groupForm.closedIds" :key="id" class="assigned-item">
              <button type="button" class="link-btn" @click="openEditScheduleById(id)">
                {{ resolveScheduleName(id) }}
              </button>
              <button type="button" class="remove-btn" title="Quitar" @click="removeScheduleFromGroup('closedIds', id)">
                <X :size="14" />
              </button>
            </li>
          </ul>
        </div>

        <div class="table-card">
          <h3>Holiday Schedules</h3>
          <select class="add-select" @change="addScheduleToGroup('holidayIds', $event)">
            <option value="">+ Agregar schedule existente...</option>
            <option v-for="s in overview?.schedules" :key="s.id" :value="s.id">{{ s.name }}</option>
          </select>
          <div v-if="groupForm.holidayIds.length === 0" class="empty-box">No holiday schedules are assigned</div>
          <ul v-else class="assigned-list">
            <li v-for="id in groupForm.holidayIds" :key="id" class="assigned-item">
              <button type="button" class="link-btn" @click="openEditScheduleById(id)">
                {{ resolveScheduleName(id) }}
              </button>
              <button type="button" class="remove-btn" title="Quitar" @click="removeScheduleFromGroup('holidayIds', id)">
                <X :size="14" />
              </button>
            </li>
          </ul>
        </div>
      </div>

      <!-- CALENDAR -->
      <div v-if="groupEditorTab === 'calendar'" class="table-card">
        <div class="cal-toolbar">
          <div class="cal-nav">
            <button type="button" class="cal-nav-btn" @click="weekOffset--"><ChevronLeft :size="15" /></button>
            <button type="button" class="cal-nav-btn" @click="weekOffset++"><ChevronRight :size="15" /></button>
            <button type="button" class="btn-icon" @click="weekOffset = 0">Hoy</button>
          </div>
          <strong>{{ weekRangeLabel }}</strong>
          <div class="cal-mode-switch">
            <button :class="{ active: calendarMode === 'week' }" @click="calendarMode = 'week'">Week</button>
            <button :class="{ active: calendarMode === '10days' }" @click="calendarMode = '10days'">10 Days</button>
            <button :class="{ active: calendarMode === 'month' }" @click="calendarMode = 'month'">Month</button>
          </div>
        </div>

        <div v-if="calendarMode === 'month'" class="cal-month-grid">
          <div v-for="day in calendarDays" :key="day.isoDate" class="cal-col" :class="{ today: day.isToday }">
            <div class="cal-col-head">{{ day.label }}</div>
            <div class="cal-col-body">
              <button
                v-for="ev in getDayEvents(day.isoDate, day.dayCode)"
                :key="`${day.isoDate}-${ev.id}-${ev.kind}`"
                type="button"
                class="cal-event"
                :class="`ev-${ev.kind}`"
                @click="openEditScheduleById(ev.id)"
              >
                <span class="ev-time">{{ ev.time }}</span>
                <span class="ev-name">{{ ev.name }}</span>
              </button>
            </div>
          </div>
        </div>

        <div v-else class="cal-time-wrap">
          <div class="cal-time-grid" :style="{ gridTemplateColumns: `68px repeat(${calendarDays.length}, minmax(110px, 1fr))` }">
            <div class="cal-time-corner"></div>
            <div
              v-for="day in calendarDays"
              :key="`head-${day.isoDate}`"
              class="cal-col-head"
              :class="{ today: day.isToday }"
            >
              {{ day.label }}
            </div>

            <div class="cal-hours-axis">
              <div v-for="h in calendarHours" :key="h" class="cal-hour-label">{{ formatHourLabel(h) }}</div>
            </div>

            <div
              v-for="day in calendarDays"
              :key="`body-${day.isoDate}`"
              class="cal-day-lane"
              :class="{ today: day.isToday }"
            >
              <div v-for="h in calendarHours" :key="h" class="cal-hour-slot"></div>
              <div
                v-if="day.isToday && currentTimeLineTopPx !== null"
                class="cal-now-line"
                :style="{ top: `${currentTimeLineTopPx}px` }"
              ></div>
              <button
                v-for="ev in getTimedEvents(day.isoDate, day.dayCode)"
                :key="`${day.isoDate}-${ev.id}-${ev.kind}`"
                type="button"
                class="cal-timed-event"
                :class="`ev-${ev.kind}`"
                :style="{ top: `${ev.topPx}px`, height: `${ev.heightPx}px` }"
                @click="openEditScheduleById(ev.id)"
              >
                <span class="ev-time">{{ ev.time }}</span>
                <span class="ev-name">{{ ev.name }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- MAIN LIST VIEW -->
    <template v-else>
      <div class="sched-header">
        <div>
          <span class="eyebrow">ARCHITECT · CONTROL DE HORARIOS</span>
          <h2>Horarios, Schedule Groups y Colas</h2>
        </div>
        <div class="sched-actions">
          <button type="button" class="btn-secondary" :disabled="loading" @click="loadData">
            <RefreshCw :size="15" /> Actualizar
          </button>
          <button
            v-if="overview?.available"
            type="button"
            class="btn-primary"
            @click="openCreateSchedule"
          >
            <Plus :size="15" /> Nuevo Schedule
          </button>
        </div>
      </div>

      <div v-if="overview && !overview.available && overview.permissionError" class="perm-alert">
        <AlertTriangle :size="20" />
        <div>
          <strong>Permisos OAuth requeridos</strong>
          <p>{{ overview.permissionError }}</p>
          <div class="perm-list">
            <code v-for="perm in overview.requiredPermissions" :key="perm">{{ perm }}</code>
          </div>
        </div>
      </div>

      <div v-if="errorMessage" class="msg-error">{{ errorMessage }}</div>
      <div v-if="actionFeedback" class="msg-ok">{{ actionFeedback }}</div>

      <div v-if="overview?.available" class="sched-kpis">
        <div class="kpi-card">
          <span>Schedule Groups</span>
          <strong>{{ overview.scheduleGroups.length }}</strong>
        </div>
        <div class="kpi-card">
          <span>Schedules</span>
          <strong>{{ overview.schedules.length }}</strong>
        </div>
        <div class="kpi-card">
          <span>Colas</span>
          <strong>{{ overview.queues.length }}</strong>
        </div>
        <div class="kpi-card">
          <span>Automatizaciones pendientes</span>
          <strong>{{ pendingAutomationsCount }}</strong>
        </div>
      </div>

      <div v-if="overview?.available" class="sched-toolbar">
        <div class="subtabs">
          <button :class="{ active: subTab === 'groups' }" @click="subTab = 'groups'">
            Schedule Groups ({{ filteredGroups.length }})
          </button>
          <button :class="{ active: subTab === 'schedules' }" @click="subTab = 'schedules'">
            Schedules ({{ filteredSchedules.length }})
          </button>
          <button :class="{ active: subTab === 'queues' }" @click="subTab = 'queues'">
            Colas ({{ filteredQueues.length }})
          </button>
          <button :class="{ active: subTab === 'automations' }" @click="subTab = 'automations'">
            Automatización ({{ overview.automations.length }})
          </button>
        </div>
        <div class="search-box">
          <Search :size="15" />
          <input v-model="search" type="text" placeholder="Buscar por nombre..." />
        </div>
      </div>

      <!-- Schedule Groups -->
      <div v-if="overview?.available && subTab === 'groups'" class="table-card">
        <table class="sched-table">
          <thead>
            <tr>
              <th>Schedule Group</th>
              <th>Zona Horaria</th>
              <th>Abierto</th>
              <th>Cerrado</th>
              <th>Feriados</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="g in filteredGroups" :key="g.id">
              <td><strong>{{ g.name }}</strong></td>
              <td><code>{{ g.timeZone }}</code></td>
              <td>{{ g.openSchedules?.map((s) => s.name || s.id).join(", ") || "—" }}</td>
              <td>{{ g.closedSchedules?.map((s) => s.name || s.id).join(", ") || "—" }}</td>
              <td>{{ g.holidaySchedules?.map((s) => s.name || s.id).join(", ") || "—" }}</td>
              <td>
                <button type="button" class="btn-icon" @click="openEditGroup(g, 'overview')">
                  <Edit3 :size="14" /> Editar
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Schedules -->
      <div v-if="overview?.available && subTab === 'schedules'" class="table-card">
        <table class="sched-table">
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Inicio</th>
              <th>Fin</th>
              <th>Recurrencia (RRULE)</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in filteredSchedules" :key="s.id">
              <td><strong>{{ s.name }}</strong></td>
              <td><code>{{ s.start }}</code></td>
              <td><code>{{ s.end }}</code></td>
              <td><code>{{ s.rrule || "—" }}</code></td>
              <td class="row-actions">
                <button type="button" class="btn-icon" @click="openEditSchedule(s)">
                  <Edit3 :size="14" /> Editar
                </button>
                <button type="button" class="btn-icon btn-danger" @click="removeSchedule(s)">
                  <Trash2 :size="14" /> Eliminar
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Queues -->
      <div v-if="overview?.available && subTab === 'queues'" class="table-card">
        <table class="sched-table">
          <thead>
            <tr>
              <th>Cola</th>
              <th>ID</th>
              <th>Miembros</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="q in filteredQueues" :key="q.id">
              <td><strong>{{ q.name }}</strong></td>
              <td><code>{{ q.id }}</code></td>
              <td>{{ q.memberCount ?? "—" }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Automations -->
      <div v-if="overview?.available && subTab === 'automations'" class="auto-grid">
        <div class="table-card auto-form-card">
          <h3><CalendarClock :size="16" /> Programar cambio automático</h3>
          <div class="form-grid">
            <label>
              Schedule objetivo
              <select v-model="autoForm.scheduleId">
                <option value="">Selecciona un Schedule...</option>
                <option v-for="s in overview.schedules" :key="s.id" :value="s.id">{{ s.name }}</option>
              </select>
            </label>
            <label>
              Fecha y hora de ejecución
              <input v-model="autoForm.runAt" type="datetime-local" />
            </label>
            <label>
              Nuevo inicio (ISO)
              <input v-model="autoForm.newStart" type="text" placeholder="2026-12-24T08:00:00.000" />
            </label>
            <label>
              Nuevo fin (ISO)
              <input v-model="autoForm.newEnd" type="text" placeholder="2026-12-24T13:00:00.000" />
            </label>
            <label>
              Descripción
              <input v-model="autoForm.description" type="text" placeholder="Ej. Horario especial feriado" />
            </label>
            <button type="button" class="btn-primary" :disabled="saving" @click="submitAutomation">
              <Clock :size="14" /> Programar cambio
            </button>
          </div>
        </div>

        <div class="table-card">
          <h3>Tareas programadas</h3>
          <table class="sched-table">
            <thead>
              <tr>
                <th>Objetivo</th>
                <th>Ejecución</th>
                <th>Estado</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="job in overview.automations" :key="job.id">
                <td>
                  <strong>{{ job.targetName }}</strong>
                  <div class="muted">{{ job.description }}</div>
                </td>
                <td><code>{{ new Date(job.runAt).toLocaleString() }}</code></td>
                <td><span class="status-pill" :class="job.status">{{ job.status }}</span></td>
                <td>
                  <button
                    v-if="job.status === 'pending'"
                    type="button"
                    class="btn-icon"
                    @click="cancelAutomation(job.id)"
                  >
                    <Trash2 :size="14" /> Cancelar
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- Individual Schedule Modal -->
    <div v-if="showScheduleModal" class="modal-backdrop">
      <div class="modal-card">
        <div class="modal-header">
          <h3>{{ editingSchedule ? "Editar Schedule" : "Nuevo Schedule" }}</h3>
          <button type="button" class="btn-close" @click="showScheduleModal = false"><X :size="16" /></button>
        </div>
        <div class="form-grid">
          <label>Nombre <input v-model="scheduleForm.name" type="text" /></label>
          <label>Inicio (ISO) <input v-model="scheduleForm.start" type="text" /></label>
          <label>Fin (ISO) <input v-model="scheduleForm.end" type="text" /></label>
          <label>RRULE <input v-model="scheduleForm.rrule" type="text" /></label>
          <label>Descripción <input v-model="scheduleForm.description" type="text" /></label>
        </div>
        <div class="modal-footer">
          <button
            v-if="editingSchedule"
            type="button"
            class="btn-icon btn-danger"
            :disabled="saving"
            @click="removeSchedule(editingSchedule)"
          >
            <Trash2 :size="14" /> Eliminar
          </button>
          <button type="button" class="btn-secondary" @click="showScheduleModal = false">Cancelar</button>
          <button type="button" class="btn-primary" :disabled="saving" @click="saveSchedule">
            Guardar en Genesys
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sched-wrap { display: flex; flex-direction: column; gap: 16px; }
.sched-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.sched-header h2 { margin: 4px 0 0; font-size: 20px; }
.sched-actions { display: flex; gap: 8px; }
.btn-back { display: inline-flex; align-items: center; gap: 6px; border: none; background: transparent; color: #0284c7; font-size: 12px; font-weight: 600; cursor: pointer; padding: 0; }
.info-banner { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 10px; background: #eff6ff; border: 1px solid #bfdbfe; color: #1e3a8a; font-size: 13px; }
.info-banner.info-closed { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
.cal-now-line { position: absolute; left: 0; right: 0; height: 2px; background: #ef4444; z-index: 4; pointer-events: none; }
.cal-now-line::before { content: ""; position: absolute; left: -4px; top: -3px; width: 8px; height: 8px; border-radius: 50%; background: #ef4444; }
.overview-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.group-cols { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
@media (max-width: 960px) { .overview-grid, .group-cols { grid-template-columns: 1fr; } }
.usage-list { display: flex; flex-direction: column; gap: 8px; }
.usage-row { display: flex; justify-content: space-between; padding: 10px 12px; border-radius: 8px; background: #f8fafc; border: 1px solid #f1f5f9; font-size: 13px; }
.add-select { width: 100%; padding: 8px 10px; border-radius: 8px; border: 1px solid #cbd5e1; font-size: 13px; margin-bottom: 10px; }
.empty-box { padding: 18px; text-align: center; border: 1px dashed #cbd5e1; border-radius: 8px; color: #64748b; font-size: 12px; }
.assigned-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 360px; overflow-y: auto; }
.assigned-item { display: flex; align-items: center; justify-content: space-between; padding: 7px 10px; border-radius: 8px; background: #f8fafc; border: 1px solid #e2e8f0; }
.link-btn { border: none; background: transparent; color: #0284c7; font-size: 12px; font-weight: 600; cursor: pointer; text-align: left; }
.link-btn:hover { text-decoration: underline; }
.remove-btn { border: none; background: transparent; color: #64748b; cursor: pointer; }
.cal-toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; flex-wrap: wrap; gap: 8px; }
.cal-nav { display: flex; gap: 6px; }
.genesys-tabs { display: flex; gap: 18px; border-bottom: 1px solid #e2e8f0; }
.genesys-tabs button { display: inline-flex; align-items: center; gap: 6px; padding: 10px 4px; border: none; border-bottom: 2px solid transparent; background: transparent; color: #475569; font-size: 13px; font-weight: 600; cursor: pointer; }
.genesys-tabs button.active { color: #1d4ed8; border-bottom-color: #1d4ed8; }
.cal-nav-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: none; border-radius: 6px; background: #1e293b; color: #fff; cursor: pointer; }
.cal-mode-switch { display: inline-flex; border-radius: 6px; overflow: hidden; border: 1px solid #1e293b; }
.cal-mode-switch button { border: none; background: #1e293b; color: #cbd5e1; padding: 5px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
.cal-mode-switch button.active { background: #0f172a; color: #fff; }
.cal-month-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 8px; min-width: 720px; }
.cal-time-wrap { overflow-x: auto; }
.cal-time-grid { display: grid; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
.cal-time-corner { background: #f8fafc; border-bottom: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; }
.cal-col-head.today { background: #fefce8; color: #854d0e; }
.cal-hours-axis { display: flex; flex-direction: column; border-right: 1px solid #e2e8f0; background: #f8fafc; }
.cal-hour-label { height: 34px; padding: 2px 6px; font-size: 10px; color: #64748b; text-align: right; border-bottom: 1px solid #f1f5f9; }
.cal-day-lane { position: relative; border-right: 1px solid #f1f5f9; }
.cal-day-lane.today { background: #fefce8; }
.cal-hour-slot { height: 34px; border-bottom: 1px solid #f1f5f9; }
.cal-timed-event { position: absolute; left: 3px; right: 3px; border: none; border-left: 3px solid #0284c7; background: #bae6fd; color: #0c4a6e; border-radius: 4px; padding: 3px 6px; text-align: left; cursor: pointer; display: flex; flex-direction: column; font-size: 10px; overflow: hidden; z-index: 2; }
.cal-timed-event.ev-closed { border-left-color: #64748b; background: #e2e8f0; color: #334155; }
.cal-timed-event.ev-holiday { border-left-color: #d97706; background: #fde68a; color: #92400e; }
.cal-col { border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; min-height: 220px; background: #fff; }
.cal-col.today { border-color: #0284c7; background: #f0f9ff; }
.cal-col-head { padding: 8px; text-align: center; font-size: 12px; font-weight: 700; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
.cal-col-body { padding: 6px; display: flex; flex-direction: column; gap: 6px; }
.cal-event { border: none; border-left: 3px solid #0284c7; background: #e0f2fe; color: #0c4a6e; border-radius: 6px; padding: 6px; text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 2px; font-size: 11px; }
.cal-event.ev-closed { border-left-color: #64748b; background: #f1f5f9; color: #334155; }
.cal-event.ev-holiday { border-left-color: #d97706; background: #fef3c7; color: #92400e; }
.ev-time { font-weight: 700; }
.perm-alert { display: flex; gap: 12px; padding: 14px 16px; border-radius: 12px; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
.perm-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.perm-list code { background: #fef3c7; padding: 2px 7px; border-radius: 6px; font-size: 11px; }
.msg-error { padding: 10px 14px; border-radius: 10px; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; font-size: 13px; }
.msg-ok { padding: 10px 14px; border-radius: 10px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; font-size: 13px; }
.sched-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
.kpi-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 4px; }
.kpi-card span { font-size: 12px; color: #64748b; }
.kpi-card strong { font-size: 22px; color: #0f172a; }
.sched-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.subtabs { display: flex; gap: 6px; flex-wrap: wrap; }
.subtabs button { padding: 7px 12px; border-radius: 8px; border: 1px solid #e2e8f0; background: #fff; cursor: pointer; font-size: 13px; font-weight: 600; }
.subtabs button.active { background: #0f172a; color: #fff; border-color: #0f172a; }
.search-box { display: flex; align-items: center; gap: 6px; background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 6px 10px; }
.search-box input { border: none; outline: none; font-size: 13px; }
.table-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; overflow-x: auto; }
.sched-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.sched-table th, .sched-table td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #f1f5f9; }
.sched-table th { font-size: 11px; text-transform: uppercase; color: #64748b; }
.row-actions { display: flex; gap: 6px; }
.auto-grid { display: grid; grid-template-columns: 360px 1fr; gap: 16px; }
@media (max-width: 900px) { .auto-grid { grid-template-columns: 1fr; } }
.form-grid { display: flex; flex-direction: column; gap: 10px; }
.form-grid label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #334155; }
.form-grid input, .form-grid select { padding: 8px 10px; border-radius: 8px; border: 1px solid #cbd5e1; font-size: 13px; }
.btn-primary { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 8px; border: none; background: #0f172a; color: #fff; font-weight: 600; cursor: pointer; font-size: 13px; }
.btn-secondary { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; font-weight: 600; cursor: pointer; font-size: 13px; }
.btn-icon { display: inline-flex; align-items: center; gap: 4px; padding: 5px 10px; border-radius: 6px; border: 1px solid #e2e8f0; background: #f8fafc; cursor: pointer; font-size: 12px; }
.btn-danger { color: #b91c1c; border-color: #fecaca; background: #fef2f2; }
.status-pill { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
.status-pill.pending { background: #fef3c7; color: #92400e; }
.status-pill.executed { background: #d1fae5; color: #065f46; }
.status-pill.failed { background: #fee2e2; color: #991b1b; }
.status-pill.cancelled { background: #f1f5f9; color: #64748b; }
.muted { font-size: 11px; color: #64748b; }
.modal-backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); display: flex; align-items: center; justify-content: center; z-index: 1500; }
.modal-card { background: #fff; border-radius: 14px; padding: 18px; width: 460px; max-width: calc(100vw - 24px); display: flex; flex-direction: column; gap: 14px; }
.modal-header { display: flex; justify-content: space-between; align-items: center; }
.modal-header h3 { margin: 0; font-size: 16px; }
.btn-close { border: none; background: transparent; cursor: pointer; color: #64748b; }
.modal-footer { display: flex; justify-content: flex-end; gap: 8px; }
</style>
