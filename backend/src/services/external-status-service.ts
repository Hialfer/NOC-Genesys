export type ExternalProviderStatus = "operational" | "degraded" | "outage" | "maintenance" | "unknown";

export interface ExternalComponentStatus {
  name: string;
  status: ExternalProviderStatus;
  rawStatus: string;
  description?: string;
}

export interface ExternalIncidentReport {
  title: string;
  body: string;
  updatedAt: string | null;
}

export interface ExternalProviderSummary {
  id: "meta" | "genesys" | "aws";
  name: string;
  region: string;
  status: ExternalProviderStatus;
  statusLabel: string;
  description: string;
  components: ExternalComponentStatus[];
  latestReport: ExternalIncidentReport | null;
  sourceUrl: string;
  checkedAt: string;
}

export interface ExternalStatusResponse {
  meta: ExternalProviderSummary;
  genesys: ExternalProviderSummary;
  aws: ExternalProviderSummary;
  checkedAt: string;
}

const CACHE_TTL_MS = 30_000;
let cachedResult: { data: ExternalStatusResponse; expiresAt: number } | null = null;

function translateReportToSpanish(text: string): string {
  if (!text) return "";
  const replacements: Array<[RegExp, string]> = [
    [/We are investigating issues with AWS services in the ([^\s.]+) Region\.?/gi, "Estamos investigando incidencias con servicios de AWS en la región $1."],
    [/We can confirm that a localized power issue has affected a single Availability Zone in the ([^\s.]+) Region/gi, "Confirmamos que una falla eléctrica localizada afectó una Zona de Disponibilidad en la región $1"],
    [/Genesys Cloud services in the ([^)]+\)) region remain unavailable due to significant infrastructure challenges affecting the platform provider\.?/gi, "Los servicios de Genesys Cloud en la región $1 permanecen no disponibles debido a fallas críticas de infraestructura en el proveedor de nube."],
    [/This incident has caused widespread service disruptions impacting core platform functions including/gi, "Este incidente ha provocado interrupciones generalizadas que afectan funciones centrales de la plataforma, incluyendo"],
    [/database operations/gi, "operaciones de base de datos"],
    [/virtual machine provisioning/gi, "aprovisionamiento de máquinas virtuales"],
    [/monitoring systems/gi, "sistemas de monitoreo"],
    [/message processing/gi, "procesamiento de mensajes"],
    [/storage operations/gi, "operaciones de almacenamiento"],
    [/automated workflows/gi, "flujos automatizados"],
    [/Genesys support teams remain available to assist with business continuity for customers who remain affected\.?/gi, "Los equipos de soporte de Genesys continúan disponibles para asistir con la continuidad operativa de los clientes afectados."],
    [/The fix for the high disruptions impacting ([^.]+) has been deployed and this issue is now resolved\.?/gi, "Se desplegó la corrección para las interrupciones que afectaban a $1 y el incidente ya fue resuelto."],
    [/Thank you for your patience\.?/gi, "Gracias por su paciencia."],
    [/We recommend customers make use of other Availability Zones at this time\.?/gi, "Recomendamos utilizar otras Zonas de Disponibilidad mientras se resuelve."],
    [/The other AZs in the region are functioning normally\.?/gi, "Las demás Zonas de Disponibilidad de la región operan con normalidad."]
  ];

  let out = text;
  for (const [pattern, replacement] of replacements) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function mapStatuspageIndicator(indicator?: string): ExternalProviderStatus {
  switch ((indicator ?? "").toLowerCase()) {
    case "none":
    case "operational":
      return "operational";
    case "minor":
    case "degraded_performance":
    case "partial_outage":
      return "degraded";
    case "major":
    case "critical":
    case "major_outage":
      return "outage";
    case "maintenance":
    case "under_maintenance":
      return "maintenance";
    default:
      return "unknown";
  }
}

function statusToSpanishLabel(status: ExternalProviderStatus): string {
  switch (status) {
    case "operational":
      return "OPERACIONAL";
    case "degraded":
      return "DEGRADADO";
    case "outage":
      return "INTERRUPCIÓN";
    case "maintenance":
      return "MANTENIMIENTO";
    default:
      return "SIN DATOS";
  }
}

function statusToDescription(status: ExternalProviderStatus): string {
  switch (status) {
    case "operational":
      return "Sistemas operativos";
    case "degraded":
      return "Rendimiento degradado o intermitencia";
    case "outage":
      return "Interrupción activa reportada";
    case "maintenance":
      return "Mantenimiento programado en curso";
    default:
      return "No se pudo verificar el estado";
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "NOC-Monitor/1.0"
      }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} al consultar ${url}`);
    }
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    let text: string;
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      text = new TextDecoder("utf-16be").decode(buf);
    } else if (
      (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) ||
      contentType.includes("utf-16")
    ) {
      text = new TextDecoder("utf-16le").decode(buf);
    } else {
      text = buf.toString("utf8");
    }
    return JSON.parse(text.replace(/^\uFEFF/, "")) as T;
  } finally {
    clearTimeout(timer);
  }
}

interface GenesysSummaryPayload {
  status?: { indicator?: string; description?: string };
  components?: Array<{ id?: string; name?: string; status?: string; group?: boolean }>;
  incidents?: Array<{
    name?: string;
    status?: string;
    updated_at?: string;
    incident_updates?: Array<{ body?: string; updated_at?: string }>;
  }>;
}

async function fetchGenesysStatus(checkedAt: string): Promise<ExternalProviderSummary> {
  try {
    const data = await fetchJsonWithTimeout<GenesysSummaryPayload>(
      "https://status.mypurecloud.com/api/v2/summary.json"
    );
    const overall = mapStatuspageIndicator(data.status?.indicator);
    const allComponents = data.components ?? [];
    const regionGroups = allComponents.filter((c) => c.name && c.group === true);
    const sourceList = regionGroups.length > 0 ? regionGroups : allComponents.filter((c) => c.name);

    const seenNames = new Set<string>();
    const uniqueComponents: ExternalComponentStatus[] = [];
    for (const c of sourceList) {
      const name = c.name!.trim();
      if (seenNames.has(name)) continue;
      seenNames.add(name);
      uniqueComponents.push({
        name,
        status: mapStatuspageIndicator(c.status),
        rawStatus: c.status ?? "unknown"
      });
    }

    const severityRank: Record<ExternalProviderStatus, number> = {
      outage: 0,
      degraded: 1,
      maintenance: 2,
      unknown: 3,
      operational: 4
    };
    const components = uniqueComponents
      .sort((a, b) => severityRank[a.status] - severityRank[b.status])
      .slice(0, 6)
      .map((c) => ({
        ...c,
        description:
          c.status === "operational"
            ? `Región operativa en Genesys Cloud. Las organizaciones alojadas en ${c.name} funcionan con normalidad.`
            : `Región con incidente activo en Genesys Cloud. Puede afectar llamadas, sesiones de agentes, colas y APIs de las organizaciones alojadas en ${c.name}.`
      }));

    const affectedGenesysRegions = components
      .filter((c) => c.status !== "operational")
      .map((c) => c.name);

    const firstIncident = data.incidents?.[0];
    const latestUpdate = firstIncident?.incident_updates?.[0];
    const latestReport: ExternalIncidentReport | null = firstIncident
      ? {
          title: firstIncident.name ?? "Incidente reportado",
          body: translateReportToSpanish(latestUpdate?.body ?? firstIncident.name ?? ""),
          updatedAt: latestUpdate?.updated_at ?? firstIncident.updated_at ?? null
        }
      : null;

    return {
      id: "genesys",
      name: "Genesys Cloud",
      region: affectedGenesysRegions.length > 0 ? affectedGenesysRegions.join(", ") : "Global",
      status: overall,
      statusLabel: statusToSpanishLabel(overall),
      description: data.status?.description || statusToDescription(overall),
      components,
      latestReport,
      sourceUrl: "https://status.mypurecloud.com",
      checkedAt
    };
  } catch {
    return {
      id: "genesys",
      name: "Genesys Cloud",
      region: "Global",
      status: "unknown",
      statusLabel: "SIN DATOS",
      description: "No se pudo consultar status.mypurecloud.com",
      components: [],
      latestReport: null,
      sourceUrl: "https://status.mypurecloud.com",
      checkedAt
    };
  }
}

interface MetaOrgItem {
  id?: string;
  name?: string;
  status?: string;
}

interface MetaIncidentItem {
  id?: string;
  org?: string;
  title?: string;
  description?: string;
  message?: string;
  status?: string;
  updated_at?: string;
  created_at?: string;
  updates?: Array<{ description?: string; message?: string; created_at?: string }>;
}

function mapMetaStatusString(raw?: string): ExternalProviderStatus {
  const val = (raw ?? "").toLowerCase();
  if (!val) return "unknown";
  if (val.includes("operational") || val.includes("no known") || val === "ok" || val === "none") {
    return "operational";
  }
  if (val.includes("outage") || val.includes("disruption") || val.includes("critical") || val.includes("major")) {
    return "outage";
  }
  if (val.includes("degraded") || val.includes("minor") || val.includes("partial") || val.includes("issue")) {
    return "degraded";
  }
  if (val.includes("maintenance")) {
    return "maintenance";
  }
  return "operational";
}

function getMetaComponentDescription(name: string, status: ExternalProviderStatus): string {
  const lower = name.toLowerCase();
  const prefix = status === "operational" ? "Operativo." : "Con incidente activo.";
  if (lower.includes("whatsapp")) {
    return `${prefix} Gestiona el envío y recepción de mensajes de WhatsApp Business integrados con los bots y colas.`;
  }
  if (lower.includes("cloud api")) {
    return `${prefix} API en la nube de Meta para mensajería en tiempo real; una falla retrasa o bloquea mensajes entrantes/salientes.`;
  }
  if (lower.includes("business suite")) {
    return `${prefix} Portal y herramientas de administración de cuentas comerciales, plantillas y números de Meta.`;
  }
  if (lower.includes("messenger")) {
    return `${prefix} Canal de mensajería de Facebook Messenger conectado a la atención digital.`;
  }
  return `${prefix} Servicio de plataforma Meta utilizado por integraciones digitales y APIs.`;
}

async function fetchMetaStatus(checkedAt: string): Promise<ExternalProviderSummary> {
  try {
    const [orgsRes, incidentsRes] = await Promise.allSettled([
      fetchJsonWithTimeout<MetaOrgItem[] | { orgs?: MetaOrgItem[] }>("https://metastatus.com/data/orgs.json"),
      fetchJsonWithTimeout<MetaIncidentItem[] | { incidents?: MetaIncidentItem[] }>(
        "https://metastatus.com/data/incidents.json"
      )
    ]);

    const rawOrgs =
      orgsRes.status === "fulfilled"
        ? Array.isArray(orgsRes.value)
          ? orgsRes.value
          : orgsRes.value.orgs ?? []
        : [];

    const targetKeywords = ["whatsapp", "business suite", "cloud api", "messenger", "graph"];
    const filteredOrgs = rawOrgs.filter((o) =>
      o.name ? targetKeywords.some((kw) => o.name!.toLowerCase().includes(kw)) : false
    );
    const selectedOrgs = (filteredOrgs.length > 0 ? filteredOrgs : rawOrgs).slice(0, 5);

    const components: ExternalComponentStatus[] = selectedOrgs.map((o) => {
      const st = mapMetaStatusString(o.status);
      const name = o.name ?? "Componente Meta";
      return {
        name,
        status: st,
        rawStatus: o.status ?? "operational",
        description: getMetaComponentDescription(name, st)
      };
    });

    let overall: ExternalProviderStatus = "operational";
    if (components.some((c) => c.status === "outage")) overall = "outage";
    else if (components.some((c) => c.status === "degraded")) overall = "degraded";
    else if (components.some((c) => c.status === "maintenance")) overall = "maintenance";
    else if (components.length === 0 && orgsRes.status === "rejected") overall = "unknown";

    const rawIncidents =
      incidentsRes.status === "fulfilled"
        ? Array.isArray(incidentsRes.value)
          ? incidentsRes.value
          : incidentsRes.value.incidents ?? []
        : [];

    const firstIncident = rawIncidents[0];
    const latestUpdate = firstIncident?.updates?.[0];
    const latestReport: ExternalIncidentReport | null = firstIncident
      ? {
          title: firstIncident.title ?? "Reporte reciente",
          body: translateReportToSpanish(
            latestUpdate?.description ??
              latestUpdate?.message ??
              firstIncident.description ??
              firstIncident.message ??
              firstIncident.title ??
              ""
          ),
          updatedAt:
            latestUpdate?.created_at ?? firstIncident.updated_at ?? firstIncident.created_at ?? null
        }
      : null;

    return {
      id: "meta",
      name: "Meta Business & WhatsApp API",
      region: "Global",
      status: overall,
      statusLabel: statusToSpanishLabel(overall),
      description: statusToDescription(overall),
      components,
      latestReport,
      sourceUrl: "https://metastatus.com",
      checkedAt
    };
  } catch {
    return {
      id: "meta",
      name: "Meta Business & WhatsApp API",
      region: "Global",
      status: "unknown",
      statusLabel: "SIN DATOS",
      description: "No se pudo consultar metastatus.com",
      components: [],
      latestReport: null,
      sourceUrl: "https://metastatus.com",
      checkedAt
    };
  }
}

interface AwsEventItem {
  service_name?: string;
  region_name?: string;
  service?: string;
  summary?: string;
  description?: string;
  date?: string;
  status?: number | string;
  event_log?: Array<{
    summary?: string;
    message?: string;
    status?: number | string;
    timestamp?: number;
  }>;
}

async function fetchAwsStatus(checkedAt: string): Promise<ExternalProviderSummary> {
  try {
    const events = await fetchJsonWithTimeout<AwsEventItem[]>(
      "https://health.aws.amazon.com/public/currentevents"
    );
    const current = Array.isArray(events)
      ? events.filter((e) => String(e.status ?? "0") !== "0")
      : [];

    let overall: ExternalProviderStatus = "operational";
    if (current.length > 0) {
      overall = current.some((e) => String(e.status) === "2" || String(e.status) === "3")
        ? "outage"
        : "degraded";
    }
    const genesysAwsServices: Array<{ label: string; keywords: string[]; description: string }> = [
      {
        label: "Amazon EC2 (Compute)",
        keywords: ["ec2", "multiple services"],
        description:
          "Ejecuta servidores de telefonía media/Edge en la nube, procesamiento de audio, bots y servicios centrales. Si falla, impacta llamadas y sesiones."
      },
      {
        label: "Amazon RDS (Bases de datos)",
        keywords: ["rds", "database", "multiple services"],
        description:
          "Almacena datos transaccionales y de configuración (organizaciones, colas, usuarios, permisos y enrutamiento)."
      },
      {
        label: "Amazon S3 (Almacenamiento)",
        keywords: ["s3", "storage", "multiple services"],
        description:
          "Guarda grabaciones de llamadas/pantallas, transcripciones, adjuntos de mensajería (WhatsApp/chat) y exportaciones de reportes."
      },
      {
        label: "AWS Lambda (Serverless)",
        keywords: ["lambda"],
        description:
          "Ejecuta funciones sin servidor para integraciones, Data Actions, automatizaciones de flujos y procesamiento de eventos."
      },
      {
        label: "Amazon DynamoDB",
        keywords: ["dynamodb"],
        description:
          "Base de datos NoSQL de baja latencia para estados en tiempo real: presencia de agentes, sesiones activas y colas."
      },
      {
        label: "Amazon CloudFront / Route 53",
        keywords: ["cloudfront", "route 53", "route53"],
        description:
          "Route 53 resuelve el DNS global hacia la región de Genesys y CloudFront distribuye la interfaz web con baja latencia."
      }
    ];

    const severityRank: Record<ExternalProviderStatus, number> = {
      outage: 0,
      degraded: 1,
      maintenance: 2,
      unknown: 3,
      operational: 4
    };

    const affectedRegions = Array.from(
      new Set(current.map((e) => e.region_name?.trim()).filter((r): r is string => Boolean(r)))
    );

    const components: ExternalComponentStatus[] = genesysAwsServices.map((svc) => {
      const matching = current.filter((ev) => {
        const hay = `${ev.service_name ?? ""} ${ev.service ?? ""} ${ev.summary ?? ""}`.toLowerCase();
        return svc.keywords.some((kw) => hay.includes(kw));
      });
      let st: ExternalProviderStatus = "operational";
      let raw = "operational";
      let desc = svc.description;
      if (matching.length > 0) {
        st = matching.some((e) => String(e.status) === "2" || String(e.status) === "3")
          ? "outage"
          : "degraded";
        raw = String(matching[0]?.status ?? st);
        const svcRegions = Array.from(
          new Set(matching.map((m) => m.region_name?.trim()).filter(Boolean))
        );
        if (svcRegions.length > 0) {
          desc = `Región afectada: ${svcRegions.join(", ")}. ${svc.description}`;
        }
      }
      return {
        name: svc.label,
        status: st,
        rawStatus: raw,
        description: desc
      };
    });

    components.sort((a, b) => severityRank[a.status] - severityRank[b.status]);

    const latestEvent = current[0] ?? (Array.isArray(events) ? events[0] : null) ?? null;
    const latestLog =
      latestEvent?.event_log && latestEvent.event_log.length > 0
        ? latestEvent.event_log[latestEvent.event_log.length - 1]
        : null;
    const rawTs = latestLog?.timestamp ?? (latestEvent?.date ? Number(latestEvent.date) : null);
    const latestReport: ExternalIncidentReport | null = latestEvent
      ? {
          title: latestEvent.service_name ?? latestEvent.summary ?? "Reporte AWS Health",
          body: translateReportToSpanish(
            latestLog?.message ??
              latestEvent.summary ??
              latestEvent.description ??
              latestEvent.service_name ??
              ""
          ),
          updatedAt: rawTs ? new Date(rawTs > 1e12 ? rawTs : rawTs * 1000).toISOString() : null
        }
      : null;

    return {
      id: "aws",
      name: "AWS Health Status",
      region: affectedRegions.length > 0 ? affectedRegions.join(", ") : "Global",
      status: overall,
      statusLabel: statusToSpanishLabel(overall),
      description: statusToDescription(overall),
      components,
      latestReport,
      sourceUrl: "https://health.aws.amazon.com/health/status",
      checkedAt
    };
  } catch {
    return {
      id: "aws",
      name: "AWS Health Status",
      region: "Global",
      status: "unknown",
      statusLabel: "SIN DATOS",
      description: "No se pudo consultar health.aws.amazon.com",
      components: [],
      latestReport: null,
      sourceUrl: "https://health.aws.amazon.com/health/status",
      checkedAt
    };
  }
}

export async function getExternalServicesStatus(forceRefresh = false): Promise<ExternalStatusResponse> {
  const now = Date.now();
  if (!forceRefresh && cachedResult && cachedResult.expiresAt > now) {
    return cachedResult.data;
  }

  const checkedAt = new Date().toISOString();
  const [meta, genesys, aws] = await Promise.all([
    fetchMetaStatus(checkedAt),
    fetchGenesysStatus(checkedAt),
    fetchAwsStatus(checkedAt)
  ]);

  const data: ExternalStatusResponse = {
    meta,
    genesys,
    aws,
    checkedAt
  };

  cachedResult = {
    data,
    expiresAt: now + CACHE_TTL_MS
  };

  return data;
}
