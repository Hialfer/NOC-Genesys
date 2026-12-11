import type { Request, Response, NextFunction } from "express";
import { AppError } from "../errors/app-error.js";
import { listCertificateAuthorities } from "../services/genesys-certificate-service.js";
import { listDataActions } from "../services/genesys-data-actions-service.js";
import { getFlowContainment } from "../services/genesys-flow-containment-service.js";
import { getFlowBlueprint, listOrganizationFlows } from "../services/genesys-flow-inspector-service.js";
import { listGenesysTrunksWithSrtp } from "../services/genesys-trunk-service.js";
import { queryAuditLogs } from "../services/genesys-audit-service.js";
import { getTelephonyDiagnostics } from "../services/genesys-telephony-diagnostics-service.js";
import { getMonitoringSnapshot } from "../services/monitoring-service.js";
import { diagnoseConversation, getRunbooks } from "../services/noc-support-service.js";
import { listOrganizations } from "../services/organization-service.js";
import { getWallboardCards } from "../services/wallboard-service.js";

export async function getOrganizations(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const region = typeof req.query.region === "string" ? req.query.region : undefined;
    const organizations = await listOrganizations({ search, region });
    res.json({ data: organizations, count: organizations.length });
  } catch (error) {
    next(error);
  }
}

export async function getWallboard(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const force = req.query.force === "1";
    const { cards, cached } = await getWallboardCards(force);
    res.json({ data: cards, count: cards.length, cached });
  } catch (error) {
    next(error);
  }
}

export async function getOrganizationMonitoring(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = req.params.id;
    if (typeof id !== "string" || !id.trim()) {
      throw new AppError("El identificador de organización es inválido.", 400, "INVALID_ORGANIZATION_ID");
    }
    const force = req.query.force === "1";
    const snapshot = await getMonitoringSnapshot(id, { force });
    res.json({ data: snapshot });
  } catch (error) {
    next(error);
  }
}

export async function getTrunksSrtpCiphers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const organizationId = req.query.organizationId;
    if (typeof organizationId !== "string" || !organizationId.trim()) {
      throw new AppError("Se requiere organizationId.", 400, "ORGANIZATION_ID_REQUIRED");
    }

    const trunkId = typeof req.params.trunkId === "string" ? req.params.trunkId : undefined;
    const trunks = await listGenesysTrunksWithSrtp(organizationId, trunkId);
    res.json({
      data: trunkId ? (trunks[0] ?? null) : trunks,
      count: trunkId ? (trunks[0] ? 1 : 0) : trunks.length
    });
  } catch (error) {
    next(error);
  }
}

export async function getCertificates(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const organizationId = req.query.organizationId;
    if (typeof organizationId !== "string" || !organizationId.trim()) {
      throw new AppError("Se requiere organizationId.", 400, "ORGANIZATION_ID_REQUIRED");
    }
    const certificates = await listCertificateAuthorities(organizationId);
    res.json({ data: certificates, count: certificates.length });
  } catch (error) {
    next(error);
  }
}

export async function getDataActions(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const organizationId = req.query.organizationId;
    if (typeof organizationId !== "string" || !organizationId.trim()) {
      throw new AppError("Se requiere organizationId.", 400, "ORGANIZATION_ID_REQUIRED");
    }
    res.json({ data: await listDataActions(organizationId) });
  } catch (error) {
    next(error);
  }
}

export async function getFlowContainmentController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const organizationId = req.query.organizationId;
    if (typeof organizationId !== "string" || !organizationId.trim()) {
      throw new AppError("Se requiere organizationId.", 400, "ORGANIZATION_ID_REQUIRED");
    }
    res.json({ data: await getFlowContainment(organizationId) });
  } catch (error) {
    next(error);
  }
}

export async function getFlowsListController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const organizationId = req.query.organizationId;
    if (typeof organizationId !== "string" || !organizationId.trim()) {
      throw new AppError("Se requiere organizationId.", 400, "ORGANIZATION_ID_REQUIRED");
    }
    res.json({ data: await listOrganizationFlows(organizationId) });
  } catch (error) {
    next(error);
  }
}

export async function getFlowBlueprintController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const organizationId = req.query.organizationId;
    const flowId = req.params.flowId;
    if (typeof organizationId !== "string" || !organizationId.trim()) {
      throw new AppError("Se requiere organizationId.", 400, "ORGANIZATION_ID_REQUIRED");
    }
    if (typeof flowId !== "string" || !flowId.trim()) {
      throw new AppError("Se requiere flowId.", 400, "FLOW_ID_REQUIRED");
    }
    res.json({ data: await getFlowBlueprint(organizationId, flowId.trim()) });
  } catch (error) {
    next(error);
  }
}

export async function getOrganizationRunbooks(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const organizationId = req.params.id;
    if (typeof organizationId !== "string" || !organizationId.trim()) {
      throw new AppError("Organización inválida.", 400, "ORGANIZATION_ID_REQUIRED");
    }
    res.json({ data: await getRunbooks(organizationId) });
  } catch (error) {
    next(error);
  }
}

export async function diagnoseOrganizationConversation(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const organizationId = req.params.id;
    const conversationId = req.query.conversationId;
    if (typeof organizationId !== "string" || !organizationId.trim()) {
      throw new AppError("Organización inválida.", 400, "ORGANIZATION_ID_REQUIRED");
    }
    if (typeof conversationId !== "string" || !conversationId.trim()) {
      throw new AppError("Se requiere conversationId.", 400, "CONVERSATION_ID_REQUIRED");
    }
    res.json({ data: await diagnoseConversation(organizationId, conversationId.trim()) });
  } catch (error) {
    next(error);
  }
}

export async function getOrganizationAudit(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const organizationId = req.query.organizationId;
    if (typeof organizationId !== "string" || !organizationId.trim()) {
      throw new AppError("Se requiere organizationId.", 400, "ORGANIZATION_ID_REQUIRED");
    }
    const startDate = typeof req.query.startDate === "string" && req.query.startDate.trim()
      ? req.query.startDate.trim()
      : undefined;
    const endDate = typeof req.query.endDate === "string" && req.query.endDate.trim()
      ? req.query.endDate.trim()
      : undefined;
    res.json({ data: await queryAuditLogs(organizationId, { startDate, endDate }) });
  } catch (error) {
    next(error);
  }
}

export async function getTelephonyDiagnosticsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });

  try {
    const organizationId = req.query.organizationId;
    if (typeof organizationId !== "string" || !organizationId.trim()) {
      throw new AppError("Se requiere organizationId.", 400, "ORGANIZATION_ID_REQUIRED");
    }
    const rawHours = typeof req.query.windowHours === "string" ? Number(req.query.windowHours) : undefined;
    const windowHours =
      typeof rawHours === "number" && Number.isFinite(rawHours) ? rawHours : undefined;
    const force = req.query.force === "1";

    const data = await getTelephonyDiagnostics(organizationId, {
      windowHours,
      force,
      signal: controller.signal
    });
    if (!res.writableEnded) {
      res.json({ data });
    }
  } catch (error) {
    if (error instanceof AppError && error.code === "REQUEST_ABORTED") {
      return;
    }
    next(error);
  }
}
