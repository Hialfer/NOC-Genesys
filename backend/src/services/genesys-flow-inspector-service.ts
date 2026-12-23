import { AppError } from "../errors/app-error.js";
import { genesysRequest } from "./genesys-client.js";
import { getOrganizationById } from "./organization-service.js";

export interface FlowListItem {
  id: string;
  name: string;
  type: string;
  description: string | null;
  divisionName: string | null;
  publishedVersion: string | null;
}

export interface FlowListResult {
  available: boolean;
  forbidden: boolean;
  error: string | null;
  flows: FlowListItem[];
}

export interface FlowIntentDetail {
  id: string;
  name: string;
  utterances: string[];
  utteranceCount: number;
  slots: string[];
}

export interface FlowDataActionRef {
  sequenceName: string;
  actionName: string;
  category: string | null;
  dataActionName: string | null;
  dataActionId: string | null;
  outputs: string[];
}

export interface FlowDecisionRule {
  sequenceName: string;
  actionName: string;
  actionType: string;
  condition: string | null;
  branches: string[];
}

export interface FlowExitRoute {
  sequenceName: string;
  actionType: string;
  actionName: string;
  target: string;
}

export interface FlowSequenceStep {
  trackingId: number | null;
  type: string;
  name: string;
  detail: string | null;
}

export interface FlowSequenceSummary {
  id: string;
  name: string;
  type: string;
  stepCount: number;
  steps: FlowSequenceStep[];
}

export interface FlowBlueprintResult {
  available: boolean;
  forbidden: boolean;
  error: string | null;
  flowId: string;
  name: string;
  type: string;
  defaultLanguage: string | null;
  supportedLanguages: string[];
  generatedAt: string;
  intents: FlowIntentDetail[];
  totalUtterances: number;
  dataActions: FlowDataActionRef[];
  businessRules: FlowDecisionRule[];
  exitRoutes: FlowExitRoute[];
  intentTaskMap: Array<{
    intentName: string;
    taskId: string;
    taskName: string;
    derivedTasks: string[];
  }>;
  variables: Array<{ name: string; type: string }>;
  sequences: FlowSequenceSummary[];
}

export async function listOrganizationFlows(organizationId: string): Promise<FlowListResult> {
  const organization = await getOrganizationById(organizationId);
  if (!organization) {
    throw new AppError(`No existe la organización '${organizationId}'.`, 404, "ORGANIZATION_NOT_FOUND");
  }

  try {
    const flows: FlowListItem[] = [];
    for (let pageNumber = 1; pageNumber <= 4; pageNumber++) {
      const res = await genesysRequest<{
        entities?: Array<{
          id?: string;
          name?: string;
          type?: string;
          description?: string;
          division?: { name?: string };
          publishedVersion?: { id?: string };
        }>;
        pageCount?: number;
      }>(organizationId, `/api/v2/flows?pageSize=100&pageNumber=${pageNumber}`);

      for (const f of res.entities ?? []) {
        if (!f.id || !f.name) continue;
        flows.push({
          id: f.id,
          name: f.name,
          type: f.type ?? "UNKNOWN",
          description: f.description?.trim() || null,
          divisionName: f.division?.name ?? null,
          publishedVersion: f.publishedVersion?.id ?? null
        });
      }
      if (!res.pageCount || pageNumber >= res.pageCount) break;
    }

    flows.sort((a, b) => a.name.localeCompare(b.name));
    return { available: true, forbidden: false, error: null, flows };
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 429)) {
      throw error;
    }
    const forbidden = error instanceof AppError && error.statusCode === 403;
    return {
      available: false,
      forbidden,
      error: forbidden
        ? "El cliente OAuth no tiene permiso 'architect:flow:view' para consultar flujos."
        : error instanceof AppError
          ? error.message
          : "No se pudieron listar los flujos de Architect.",
      flows: []
    };
  }
}

function extractText(val: unknown): string | null {
  if (typeof val === "string" && val.trim()) return val.trim();
  if (val && typeof val === "object") {
    const rec = val as Record<string, unknown>;
    if (typeof rec.text === "string" && rec.text.trim()) return rec.text.trim();
    if (typeof rec.exp === "string" && rec.exp.trim()) return rec.exp.trim();
    if (typeof rec.name === "string" && rec.name.trim()) return rec.name.trim();
    if (typeof rec.value === "string" && rec.value.trim()) return rec.value.trim();
  }
  return null;
}

function extractIntents(cfg: Record<string, unknown>): FlowIntentDetail[] {
  const nluMeta = (cfg.nluMetaData ?? {}) as Record<string, unknown>;
  let rawNluIntents: Array<Record<string, unknown>> = [];
  if (typeof nluMeta.rawNlu === "string" && nluMeta.rawNlu.trim()) {
    try {
      const parsed = JSON.parse(nluMeta.rawNlu) as Record<string, unknown>;
      if (Array.isArray(parsed.intents)) {
        rawNluIntents = parsed.intents as Array<Record<string, unknown>>;
      }
    } catch {
      // ignore malformed rawNlu
    }
  } else if (nluMeta.rawNlu && typeof nluMeta.rawNlu === "object") {
    const obj = nluMeta.rawNlu as Record<string, unknown>;
    if (Array.isArray(obj.intents)) {
      rawNluIntents = obj.intents as Array<Record<string, unknown>>;
    }
  }

  const nlu = (cfg.naturalLanguageUnderstanding ?? cfg.nlu ?? {}) as Record<string, unknown>;
  const rawIntents = (
    rawNluIntents.length > 0
      ? rawNluIntents
      : Array.isArray(cfg.intents)
        ? cfg.intents
        : Array.isArray(nlu.intents)
          ? nlu.intents
          : nluMeta.intents && typeof nluMeta.intents === "object" && !Array.isArray(nluMeta.intents)
            ? Object.entries(nluMeta.intents as Record<string, unknown>).map(([k, v]) => ({
                name: k,
                ...(v && typeof v === "object" ? (v as Record<string, unknown>) : {})
              }))
            : []
  ) as Array<Record<string, unknown>>;

  return rawIntents
    .map((intent, idx): FlowIntentDetail => {
      const name = String(intent.name ?? `Intent ${idx + 1}`).trim();
      const id = String(intent.id ?? name ?? idx);
      const rawUtterances = Array.isArray(intent.utterances) ? intent.utterances : [];
      const utterances: string[] = [];
      for (const u of rawUtterances) {
        if (typeof u === "string" && u.trim()) {
          utterances.push(u.trim());
        } else if (u && typeof u === "object") {
          const uRec = u as Record<string, unknown>;
          if (typeof uRec.text === "string" && uRec.text.trim()) {
            utterances.push(uRec.text.trim());
          } else if (Array.isArray(uRec.segments)) {
            const joined = uRec.segments
              .map((seg) => (seg && typeof seg === "object" ? String((seg as Record<string, unknown>).text ?? "") : ""))
              .join("")
              .trim();
            if (joined) utterances.push(joined);
          }
        }
      }
      const rawSlots = Array.isArray(intent.slotTypes)
        ? intent.slotTypes
        : Array.isArray(intent.slots)
          ? intent.slots
          : [];
      const slots = rawSlots
        .map((s) => (s && typeof s === "object" ? String((s as Record<string, unknown>).name ?? "") : String(s ?? "")))
        .filter(Boolean);

      return {
        id,
        name,
        utterances: [...new Set(utterances)],
        utteranceCount: utterances.length,
        slots
      };
    })
    .sort((a, b) => b.utteranceCount - a.utteranceCount || a.name.localeCompare(b.name));
}

export interface UtteranceUpdateItem {
  intentName: string;
  utterances: string[];
}

export interface UtteranceUpdateResult {
  updated: boolean;
  matchedIntents: number;
  addedUtterances: number;
  message: string;
  permissionError?: string;
}

export async function updateFlowUtterances(
  orgId: string,
  flowId: string,
  updates: UtteranceUpdateItem[]
): Promise<UtteranceUpdateResult> {
  if (!updates || updates.length === 0) {
    return {
      updated: false,
      matchedIntents: 0,
      addedUtterances: 0,
      message: "No se recibieron intenciones o utterances para actualizar."
    };
  }

  try {
    const flowConfig = await genesysRequest<{
      name?: string;
      nlu?: { domain?: { id?: string; version?: { id?: string } } };
      nluDomainId?: string;
    }>(orgId, `/api/v2/flows/${encodeURIComponent(flowId)}/latestconfiguration`);

    let domainId = flowConfig.nlu?.domain?.id ?? flowConfig.nluDomainId;
    let availableDomainNames: string[] = [];
    if (!domainId) {
      const flowInfo = await genesysRequest<{ name?: string }>(
        orgId,
        `/api/v2/flows/${encodeURIComponent(flowId)}`
      ).catch(() => ({ name: flowConfig.name }));
      const flowName = (flowInfo.name ?? flowConfig.name ?? "").trim().toLowerCase();

      const domainsRes = await genesysRequest<{
        entities?: Array<{ id?: string; name?: string }>;
      }>(orgId, `/api/v2/languageunderstanding/domains?pageSize=100`).catch(() => ({ entities: [] }));

      const domains = domainsRes.entities ?? [];
      availableDomainNames = domains.map((d) => d.name ?? d.id ?? "").filter(Boolean);
      const matchedDomain =
        domains.find((d) => d.name && flowName && d.name.trim().toLowerCase() === flowName) ??
        domains.find((d) => d.name && flowName && d.name.trim().toLowerCase().includes(flowName)) ??
        domains.find((d) => d.name && flowName && flowName.includes(d.name.trim().toLowerCase()));
      domainId = matchedDomain?.id;
    }

    if (!domainId) {
      return {
        updated: false,
        matchedIntents: 0,
        addedUtterances: 0,
        message:
          availableDomainNames.length > 0
            ? `No se encontró un dominio NLU para este flujo. Dominios disponibles: ${availableDomainNames.slice(0, 8).join(", ")}.`
            : "Este flujo no tiene un dominio NLU editable asociado en su configuración (y no se encontraron dominios en /api/v2/languageunderstanding/domains)."
      };
    }

    const versionsRes = await genesysRequest<{
      entities?: Array<{
        id: string;
        published?: boolean;
        intents?: Array<{ name: string; utterances?: Array<{ segments?: Array<{ text?: string }> }> }>;
      }>;
    }>(orgId, `/api/v2/languageunderstanding/domains/${encodeURIComponent(domainId)}/versions?pageSize=10`);

    const draftVersion =
      versionsRes.entities?.find((v) => v.published === false) ?? versionsRes.entities?.[0];
    if (!draftVersion?.id || !draftVersion.intents) {
      return {
        updated: false,
        matchedIntents: 0,
        addedUtterances: 0,
        message: "No se encontró una versión editable del dominio NLU."
      };
    }

    const updateMap = new Map<string, { name: string; utterances: string[] }>();
    for (const u of updates) {
      const cleanName = u.intentName.trim();
      const key = cleanName.toLowerCase();
      if (!key) continue;
      const entry = updateMap.get(key);
      if (entry) {
        entry.utterances.push(...u.utterances);
      } else {
        updateMap.set(key, { name: cleanName, utterances: [...u.utterances] });
      }
    }

    let matchedIntents = 0;
    let addedUtterances = 0;
    const handledKeys = new Set<string>();

    for (const intent of draftVersion.intents) {
      const key = intent.name.trim().toLowerCase();
      const incoming = updateMap.get(key);
      if (!incoming || incoming.utterances.length === 0) continue;
      handledKeys.add(key);
      matchedIntents++;
      const existing = new Set(
        (intent.utterances ?? [])
          .map((ut) => (ut.segments ?? []).map((s) => s.text ?? "").join("").trim().toLowerCase())
          .filter(Boolean)
      );
      if (!intent.utterances) intent.utterances = [];
      for (const phrase of incoming.utterances) {
        const clean = phrase.trim();
        if (!clean || existing.has(clean.toLowerCase())) continue;
        existing.add(clean.toLowerCase());
        intent.utterances.push({ segments: [{ text: clean }] });
        addedUtterances++;
      }
    }

    for (const [key, incoming] of updateMap.entries()) {
      if (handledKeys.has(key) || incoming.utterances.length === 0) continue;
      const existing = new Set<string>();
      const newUtterances: Array<{ segments: Array<{ text: string }> }> = [];
      for (const phrase of incoming.utterances) {
        const clean = phrase.trim();
        if (!clean || existing.has(clean.toLowerCase())) continue;
        existing.add(clean.toLowerCase());
        newUtterances.push({ segments: [{ text: clean }] });
        addedUtterances++;
      }
      if (newUtterances.length > 0) {
        (draftVersion.intents as Array<Record<string, unknown>>).push({
          name: incoming.name,
          utterances: newUtterances,
          entityTypeBindings: []
        });
        matchedIntents++;
      }
    }

    if (matchedIntents === 0 || addedUtterances === 0) {
      return {
        updated: false,
        matchedIntents,
        addedUtterances: 0,
        message:
          matchedIntents === 0
            ? "Ninguna intención del archivo coincidió con las intenciones del flujo."
            : "Todas las utterances del archivo ya existen en las intenciones del flujo."
      };
    }

    await genesysRequest(
      orgId,
      `/api/v2/languageunderstanding/domains/${encodeURIComponent(domainId)}/versions/${encodeURIComponent(draftVersion.id)}`,
      {
        method: "PUT",
        body: JSON.stringify(draftVersion)
      }
    );

    await genesysRequest(
      orgId,
      `/api/v2/languageunderstanding/domains/${encodeURIComponent(domainId)}/versions/${encodeURIComponent(draftVersion.id)}/train`,
      { method: "POST" }
    ).catch(() => undefined);

    return {
      updated: true,
      matchedIntents,
      addedUtterances,
      message: `Se agregaron ${addedUtterances} nuevas utterances en ${matchedIntents} intenciones y se inició el entrenamiento NLU.`
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("403") || msg.toLowerCase().includes("forbidden") || msg.toLowerCase().includes("permission")) {
      return {
        updated: false,
        matchedIntents: 0,
        addedUtterances: 0,
        permissionError:
          "El cliente OAuth no tiene permisos para editar NLU/Utterances (requiere languageunderstanding:domain:edit y architect:flow:view).",
        message: "Permisos OAuth insuficientes para actualizar utterances."
      };
    }
    return {
      updated: false,
      matchedIntents: 0,
      addedUtterances: 0,
      message: msg || "Error al actualizar utterances en Genesys Cloud."
    };
  }
}

export async function getFlowBlueprint(
  organizationId: string,
  flowId: string
): Promise<FlowBlueprintResult> {
  const organization = await getOrganizationById(organizationId);
  if (!organization) {
    throw new AppError(`No existe la organización '${organizationId}'.`, 404, "ORGANIZATION_NOT_FOUND");
  }

  try {
    const cfg = await genesysRequest<Record<string, unknown>>(
      organizationId,
      `/api/v2/flows/${encodeURIComponent(flowId)}/latestconfiguration`
    );

    const intents = extractIntents(cfg);
    const totalUtterances = intents.reduce((sum, i) => sum + i.utteranceCount, 0);

    const rawVars = Array.isArray(cfg.variables) ? (cfg.variables as Array<Record<string, unknown>>) : [];
    const variables = rawVars
      .map((v) => ({
        name: String(v.name ?? ""),
        type: String(v.type ?? "unknown")
      }))
      .filter((v) => v.name)
      .slice(0, 60);

    const rawSequences = Array.isArray(cfg.flowSequenceItemList)
      ? (cfg.flowSequenceItemList as Array<Record<string, unknown>>)
      : [];

    const dataActions: FlowDataActionRef[] = [];
    const businessRules: FlowDecisionRule[] = [];
    const exitRoutes: FlowExitRoute[] = [];
    const sequences: FlowSequenceSummary[] = [];
    const seqNameById = new Map<string, string>();
    const derivedBySeqId = new Map<string, Set<string>>();

    for (const seq of rawSequences) {
      const seqId = String(seq.id ?? "");
      const seqName = String(seq.name ?? seqId ?? "Secuencia");
      if (seqId) seqNameById.set(seqId, seqName);
    }

    for (const seq of rawSequences) {
      const seqId = String(seq.id ?? "");
      const seqName = String(seq.name ?? seqId ?? "Secuencia");
      const seqType = String(seq.__type ?? seq.type ?? "Task");
      const actionList = Array.isArray(seq.actionList)
        ? (seq.actionList as Array<Record<string, unknown>>)
        : [];
      const steps: FlowSequenceStep[] = [];

      for (const act of actionList) {
        const actType = String(act.__type ?? act.type ?? "Action");
        const actName = String(act.name ?? actType);
        const trackingId = typeof act.trackingId === "number" ? act.trackingId : null;
        let detail: string | null = null;

        if (/dataaction/i.test(actType)) {
          const daObj = (act.dataAction ?? {}) as Record<string, unknown>;
          const cat = extractText(act.category) ?? extractText(daObj.category);
          const daName = extractText(daObj.name) ?? extractText(act.dataActionName) ?? actName;
          const daId = extractText(daObj.id) ?? extractText(act.dataActionId);
          const outputs = Object.keys(act).filter((k) => /output|success|failure|timeout/i.test(k));
          dataActions.push({
            sequenceName: seqName,
            actionName: actName,
            category: cat,
            dataActionName: daName,
            dataActionId: daId,
            outputs
          });
          detail = [cat, daName].filter(Boolean).join(" · ") || null;
        } else if (/decision|switch|wait/i.test(actType)) {
          const condition = extractText(act.condition) ?? extractText(act.expression);
          const branches: string[] = [];
          if (act.yesAction || act.yes) branches.push("Sí");
          if (act.noAction || act.no) branches.push("No");
          if (Array.isArray(act.cases)) {
            for (const c of act.cases as Array<Record<string, unknown>>) {
              const lbl = extractText(c.value) ?? extractText(c.name);
              if (lbl) branches.push(lbl);
            }
          }
          businessRules.push({
            sequenceName: seqName,
            actionName: actName,
            actionType: actType,
            condition,
            branches
          });
          detail = condition ? `Condición: ${condition}` : null;
        } else if (/calltask|transfertask|jumptoreusabletask/i.test(actType)) {
          const targetId =
            typeof act.taskReference === "string"
              ? act.taskReference
              : typeof act.targetTaskId === "string"
                ? act.targetTaskId
                : "";
          const targetName =
            (typeof act.taskName === "string" && act.taskName.trim()) ||
            (typeof act.targetTaskName === "string" && act.targetTaskName.trim()) ||
            (targetId ? seqNameById.get(targetId) : undefined) ||
            targetId ||
            actName;
          const label = targetName;
          const set = derivedBySeqId.get(seqId) ?? new Set<string>();
          set.add(label);
          derivedBySeqId.set(seqId, set);
          detail = `Deriva a: ${label}`;
        } else if (/transfer|disconnect|exit|jump/i.test(actType)) {
          const target =
            extractText(act.targetQueue) ??
            extractText(act.targetFlow) ??
            extractText(act.targetUser) ??
            extractText(act.number) ??
            extractText(act.target) ??
            actType;
          exitRoutes.push({
            sequenceName: seqName,
            actionType: actType,
            actionName: actName,
            target
          });
          detail = `Destino: ${target}`;
        }

        steps.push({ trackingId, type: actType, name: actName, detail });
      }

      sequences.push({
        id: seqId,
        name: seqName,
        type: seqType,
        stepCount: steps.length,
        steps: steps.slice(0, 80)
      });
    }

    const mappingsObj = ((cfg.nluMetaData as Record<string, unknown> | undefined)?.mappings ?? {}) as Record<string, unknown>;
    const intentsToTasks = (mappingsObj.intentsToReusableTasks ?? {}) as Record<string, { id?: string }>;
    const intentTaskMap = Object.entries(intentsToTasks)
      .map(([intentName, refObj]) => {
        const taskId = typeof refObj?.id === "string" ? refObj.id : "";
        const taskName = (taskId && seqNameById.get(taskId)) || taskId || "Sin tarea";
        const derivedTasks = [...(derivedBySeqId.get(taskId) ?? [])];
        return { intentName, taskId, taskName, derivedTasks };
      })
      .sort((a, b) => a.intentName.localeCompare(b.intentName));

    return {
      available: true,
      forbidden: false,
      error: null,
      flowId,
      name: String(cfg.name ?? flowId),
      type: String(cfg.type ?? "UNKNOWN"),
      defaultLanguage: typeof cfg.defaultLanguage === "string" ? cfg.defaultLanguage : null,
      supportedLanguages: Array.isArray(cfg.supportedLanguages)
        ? cfg.supportedLanguages.map((l) => String(l))
        : [],
      generatedAt: new Date().toISOString(),
      intents,
      totalUtterances,
      dataActions,
      businessRules,
      exitRoutes,
      intentTaskMap,
      variables,
      sequences
    };
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 429)) {
      throw error;
    }
    const forbidden = error instanceof AppError && error.statusCode === 403;
    return {
      available: false,
      forbidden,
      error: forbidden
        ? "El cliente OAuth no tiene permiso 'architect:flow:view' para leer la configuración del flujo."
        : error instanceof AppError
          ? error.message
          : "No se pudo leer la configuración interna del flujo.",
      flowId,
      name: flowId,
      type: "UNKNOWN",
      defaultLanguage: null,
      supportedLanguages: [],
      generatedAt: new Date().toISOString(),
      intents: [],
      totalUtterances: 0,
      dataActions: [],
      businessRules: [],
      exitRoutes: [],
      intentTaskMap: [],
      variables: [],
      sequences: []
    };
  }
}
