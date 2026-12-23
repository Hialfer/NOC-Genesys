import { genesysRequest } from "./genesys-client.js";

export interface ScheduleRef {
  id: string;
  name?: string;
}

export interface GenesysSchedule {
  id: string;
  name: string;
  description?: string;
  start: string;
  end: string;
  rrule?: string;
  version?: number;
}

export interface GenesysScheduleGroup {
  id: string;
  name: string;
  description?: string;
  timeZone: string;
  openSchedules: ScheduleRef[];
  closedSchedules: ScheduleRef[];
  holidaySchedules: ScheduleRef[];
  version?: number;
}

export interface GenesysQueueSummary {
  id: string;
  name: string;
  memberCount?: number;
}

export interface ScheduleAutomationJob {
  id: string;
  organizationId: string;
  targetType: "schedule" | "scheduleGroup";
  targetId: string;
  targetName: string;
  runAt: string;
  description: string;
  payload: Record<string, unknown>;
  status: "pending" | "executed" | "failed" | "cancelled";
  error?: string;
  createdAt: string;
}

export interface SchedulesOverviewResult {
  available: boolean;
  permissionError?: string;
  requiredPermissions: string[];
  scheduleGroups: GenesysScheduleGroup[];
  schedules: GenesysSchedule[];
  queues: GenesysQueueSummary[];
  automations: ScheduleAutomationJob[];
}

const REQUIRED_PERMISSIONS = [
  "architect:schedule:view",
  "architect:schedule:edit",
  "architect:schedule:add",
  "architect:scheduleGroup:view",
  "architect:scheduleGroup:edit",
  "routing:queue:view"
];

const automationJobs = new Map<string, ScheduleAutomationJob>();
const automationTimers = new Map<string, ReturnType<typeof setTimeout>>();

function isPermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("403") || msg.toLowerCase().includes("forbidden") || msg.toLowerCase().includes("permission");
}

export async function getOrganizationSchedulesOverview(
  orgId: string
): Promise<SchedulesOverviewResult> {
  const automations = Array.from(automationJobs.values()).filter(
    (j) => j.organizationId === orgId
  );

  try {
    const [groupsRes, schedulesRes, queuesRes] = await Promise.all([
      genesysRequest<{ entities?: GenesysScheduleGroup[] }>(orgId, "/api/v2/architect/schedulegroups?pageSize=100"),
      genesysRequest<{ entities?: GenesysSchedule[] }>(orgId, "/api/v2/architect/schedules?pageSize=100"),
      genesysRequest<{ entities?: GenesysQueueSummary[] }>(orgId, "/api/v2/routing/queues?pageSize=100").catch(
        () => ({ entities: [] })
      )
    ]);

    return {
      available: true,
      requiredPermissions: REQUIRED_PERMISSIONS,
      scheduleGroups: groupsRes.entities ?? [],
      schedules: schedulesRes.entities ?? [],
      queues: queuesRes.entities ?? [],
      automations
    };
  } catch (err) {
    if (isPermissionError(err)) {
      return {
        available: false,
        permissionError:
          "El cliente OAuth no tiene permisos suficientes para consultar o modificar Horarios (Schedules / Schedule Groups) en Genesys Cloud.",
        requiredPermissions: REQUIRED_PERMISSIONS,
        scheduleGroups: [],
        schedules: [],
        queues: [],
        automations
      };
    }
    throw err;
  }
}

export async function createOrganizationSchedule(
  orgId: string,
  body: { name: string; start: string; end: string; rrule?: string; description?: string }
): Promise<GenesysSchedule> {
  return genesysRequest<GenesysSchedule>(orgId, "/api/v2/architect/schedules", {
    method: "POST",
    body: JSON.stringify(body)
  });
}

export async function updateOrganizationSchedule(
  orgId: string,
  scheduleId: string,
  body: { name: string; start: string; end: string; rrule?: string; description?: string; version?: number }
): Promise<GenesysSchedule> {
  return genesysRequest<GenesysSchedule>(orgId, `/api/v2/architect/schedules/${encodeURIComponent(scheduleId)}`, {
    method: "PUT",
    body: JSON.stringify(body)
  });
}

export async function deleteOrganizationSchedule(
  orgId: string,
  scheduleId: string
): Promise<void> {
  await genesysRequest<unknown>(orgId, `/api/v2/architect/schedules/${encodeURIComponent(scheduleId)}`, {
    method: "DELETE"
  });
}

export async function updateOrganizationScheduleGroup(
  orgId: string,
  scheduleGroupId: string,
  body: {
    name: string;
    timeZone: string;
    openSchedules: ScheduleRef[];
    closedSchedules: ScheduleRef[];
    holidaySchedules: ScheduleRef[];
    description?: string;
    version?: number;
  }
): Promise<GenesysScheduleGroup> {
  return genesysRequest<GenesysScheduleGroup>(
    orgId,
    `/api/v2/architect/schedulegroups/${encodeURIComponent(scheduleGroupId)}`,
    {
      method: "PUT",
      body: JSON.stringify(body)
    }
  );
}

export function listScheduleAutomations(orgId: string): ScheduleAutomationJob[] {
  return Array.from(automationJobs.values()).filter((j) => j.organizationId === orgId);
}

export function createScheduleAutomation(input: {
  organizationId: string;
  targetType: "schedule" | "scheduleGroup";
  targetId: string;
  targetName: string;
  runAt: string;
  description: string;
  payload: Record<string, unknown>;
}): ScheduleAutomationJob {
  const runTime = new Date(input.runAt).getTime();
  if (Number.isNaN(runTime) || runTime <= Date.now()) {
    throw new Error("La fecha/hora programada debe ser futura.");
  }

  const id = `sched_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const job: ScheduleAutomationJob = {
    id,
    organizationId: input.organizationId,
    targetType: input.targetType,
    targetId: input.targetId,
    targetName: input.targetName,
    runAt: new Date(runTime).toISOString(),
    description: input.description,
    payload: input.payload,
    status: "pending",
    createdAt: new Date().toISOString()
  };

  const delayMs = Math.min(runTime - Date.now(), 2_147_483_647);
  const timer = setTimeout(async () => {
    automationTimers.delete(id);
    if (job.status !== "pending") return;
    try {
      if (job.targetType === "schedule") {
        await updateOrganizationSchedule(
          job.organizationId,
          job.targetId,
          job.payload as { name: string; start: string; end: string; rrule?: string; description?: string; version?: number }
        );
      } else {
        await updateOrganizationScheduleGroup(
          job.organizationId,
          job.targetId,
          job.payload as {
            name: string;
            timeZone: string;
            openSchedules: ScheduleRef[];
            closedSchedules: ScheduleRef[];
            holidaySchedules: ScheduleRef[];
            description?: string;
            version?: number;
          }
        );
      }
      job.status = "executed";
    } catch (err) {
      job.status = "failed";
      job.error = err instanceof Error ? err.message : String(err);
    }
  }, delayMs);

  automationJobs.set(id, job);
  automationTimers.set(id, timer);
  return job;
}

export function cancelScheduleAutomation(jobId: string): boolean {
  const job = automationJobs.get(jobId);
  if (!job) return false;
  const timer = automationTimers.get(jobId);
  if (timer) {
    clearTimeout(timer);
    automationTimers.delete(jobId);
  }
  job.status = "cancelled";
  return true;
}
