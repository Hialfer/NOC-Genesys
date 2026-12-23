import { Router } from "express";
import {
  cancelRecordingJob,
  createRecordingJob,
  executeRecordingJob,
  getFailedRecordings,
  getRecordingJob,
  getStorageUsage,
  listRecordingJobs
} from "../services/genesys-recording-jobs-service.js";
import { getExternalServicesStatus } from "../services/external-status-service.js";
import { updateFlowUtterances } from "../services/genesys-flow-inspector-service.js";
import {
  cancelScheduleAutomation,
  createOrganizationSchedule,
  createScheduleAutomation,
  deleteOrganizationSchedule,
  getOrganizationSchedulesOverview,
  listScheduleAutomations,
  updateOrganizationSchedule,
  updateOrganizationScheduleGroup
} from "../services/genesys-schedules-service.js";
import {
  getWallboard,
  getOrganizationMonitoring,
  getOrganizations,
  getCertificates,
  getDataActions,
  getFlowContainmentController,
  getFlowsListController,
  getFlowBlueprintController,
  getOrganizationAudit,
  getTelephonyDiagnosticsController,
  diagnoseOrganizationConversation,
  getTrunksSrtpCiphers
} from "../controllers/organization-controller.js";

export const apiRouter = Router();

apiRouter.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "noc-api", timestamp: new Date().toISOString() });
});
apiRouter.get("/wallboard", getWallboard);
apiRouter.get("/organizaciones", getOrganizations);
apiRouter.get("/organizaciones/:id/monitoreo", getOrganizationMonitoring);
apiRouter.get("/trunks/srtp-ciphers", getTrunksSrtpCiphers);
apiRouter.get("/trunks/:trunkId/srtp-ciphers", getTrunksSrtpCiphers);
apiRouter.get("/certificates", getCertificates);
apiRouter.get("/data-actions", getDataActions);
apiRouter.get("/flow-containment", getFlowContainmentController);
apiRouter.get("/flows", getFlowsListController);
apiRouter.get("/flows/:flowId/blueprint", getFlowBlueprintController);
apiRouter.post("/flows/:flowId/utterances", async (req, res, next) => {
  try {
    const { orgId, updates } = req.body ?? {};
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const result = await updateFlowUtterances(String(orgId), req.params.flowId, updates ?? []);
    res.json(result);
  } catch (err) {
    next(err);
  }
});
apiRouter.get("/telephony-diagnostics", getTelephonyDiagnosticsController);
apiRouter.get("/audit", getOrganizationAudit);
apiRouter.get("/organizaciones/:id/diagnostico", diagnoseOrganizationConversation);
apiRouter.get("/recording-storage", async (req, res, next) => {
  try {
    const orgId = String(req.query.orgId ?? "").trim();
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const startDate = req.query.startDate ? String(req.query.startDate) : undefined;
    const endDate = req.query.endDate ? String(req.query.endDate) : undefined;
    const data = await getStorageUsage(orgId, startDate, endDate);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

apiRouter.get("/recording-jobs", async (req, res, next) => {
  try {
    const orgId = String(req.query.orgId ?? "").trim();
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const pageSize = Number(req.query.pageSize ?? 25) || 25;
    const data = await listRecordingJobs(orgId, pageSize);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

apiRouter.post("/recording-jobs", async (req, res, next) => {
  try {
    const { orgId, ...body } = req.body ?? {};
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const data = await createRecordingJob(String(orgId), body);
    res.status(201).json({ data });
  } catch (err) {
    next(err);
  }
});

apiRouter.get("/recording-jobs/:jobId", async (req, res, next) => {
  try {
    const orgId = String(req.query.orgId ?? "").trim();
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const data = await getRecordingJob(orgId, req.params.jobId);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

apiRouter.put("/recording-jobs/:jobId/execute", async (req, res, next) => {
  try {
    const { orgId } = req.body ?? {};
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const data = await executeRecordingJob(String(orgId), req.params.jobId);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

apiRouter.delete("/recording-jobs/:jobId", async (req, res, next) => {
  try {
    const orgId = String(req.query.orgId ?? "").trim();
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const data = await cancelRecordingJob(orgId, req.params.jobId);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

apiRouter.get("/recording-jobs/:jobId/failed", async (req, res, next) => {
  try {
    const orgId = String(req.query.orgId ?? "").trim();
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const data = await getFailedRecordings(orgId, req.params.jobId);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

apiRouter.get("/external-status", async (req, res, next) => {
  try {
    const forceRefresh = req.query.refresh === "true";
    const data = await getExternalServicesStatus(forceRefresh);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

apiRouter.get("/schedules", async (req, res, next) => {
  try {
    const orgId = String(req.query.orgId ?? "").trim();
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const data = await getOrganizationSchedulesOverview(orgId);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

apiRouter.post("/schedules", async (req, res, next) => {
  try {
    const { orgId, ...body } = req.body ?? {};
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const created = await createOrganizationSchedule(String(orgId), body);
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

apiRouter.put("/schedules/:scheduleId", async (req, res, next) => {
  try {
    const { orgId, ...body } = req.body ?? {};
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const updated = await updateOrganizationSchedule(String(orgId), req.params.scheduleId, body);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

apiRouter.delete("/schedules/:scheduleId", async (req, res, next) => {
  try {
    const orgId = String(req.query.orgId ?? "").trim();
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    await deleteOrganizationSchedule(orgId, req.params.scheduleId);
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

apiRouter.put("/schedule-groups/:scheduleGroupId", async (req, res, next) => {
  try {
    const { orgId, ...body } = req.body ?? {};
    if (!orgId) return res.status(400).json({ error: { message: "orgId es requerido" } });
    const updated = await updateOrganizationScheduleGroup(
      String(orgId),
      req.params.scheduleGroupId,
      body
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

apiRouter.get("/schedules/automations", (req, res) => {
  const orgId = String(req.query.orgId ?? "").trim();
  res.json({ automations: listScheduleAutomations(orgId) });
});

apiRouter.post("/schedules/automations", (req, res, next) => {
  try {
    const job = createScheduleAutomation(req.body);
    res.status(201).json(job);
  } catch (err) {
    next(err);
  }
});

apiRouter.delete("/schedules/automations/:jobId", (req, res) => {
  const ok = cancelScheduleAutomation(req.params.jobId);
  res.json({ cancelled: ok });
});
