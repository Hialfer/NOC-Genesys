import { Router } from "express";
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
  getOrganizationRunbooks,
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
apiRouter.get("/telephony-diagnostics", getTelephonyDiagnosticsController);
apiRouter.get("/audit", getOrganizationAudit);
apiRouter.get("/organizaciones/:id/runbooks", getOrganizationRunbooks);
apiRouter.get("/organizaciones/:id/diagnostico", diagnoseOrganizationConversation);
