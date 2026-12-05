import { AppError } from "../errors/app-error.js";
import { genesysRequest } from "./genesys-client.js";

export interface SrtpCipherTrunk {
  trunkId: string;
  trunkName: string;
  trunkType: string | null;
  trunkBaseId: string | null;
  trunkBaseName: string | null;
  prioritizedSrtpCipherSuites: string[];
  inherited: boolean;
  source: "Genesys Cloud";
  inService: boolean;
  enabled: boolean;
  connected: boolean | null;
  inboundCalls: number | null;
  outboundCalls: number | null;
  maxConcurrentCalls: number | null;
  qosMismatchCount: number | null;
  sipServers: string[];
  aclAllowIps: string[];
  inboundTerminationUri: string | null;
  siteId: string | null;
  siteName: string | null;
  transport: string | null;
  maxCallRate: string | null;
  terminationFqdn: string | null;
  preferredCodecs: string[];
}

const TRUNK_BASE_CACHE_TTL_MS = 3 * 60 * 1000;
const trunkBaseListCache = new Map<string, { expiresAt: number; bases: Record<string, unknown>[] }>();
const inFlightTrunkBases = new Map<string, Promise<Record<string, unknown>[]>>();

function extractPropValue(properties: Record<string, unknown> | undefined, candidates: string[]): unknown {
  if (!properties) return undefined;
  const prop = findPropertyCaseInsensitive(properties, candidates);
  if (!prop || typeof prop !== "object") return undefined;
  const value = (prop as Record<string, unknown>).value as Record<string, unknown> | undefined;
  return value?.instance !== undefined ? value.instance : value?.default;
}

function extractStringProp(properties: Record<string, unknown> | undefined, candidates: string[]): string | null {
  const raw = extractPropValue(properties, candidates);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function extractTrunkMetadata(
  properties: Record<string, unknown> | undefined,
  siteRecord?: Record<string, unknown>
) {
  const sipServers = normalizeCipherList(
    extractPropValue(properties, ["trunk_transport_serverProxyList"])
  );
  const aclAllowIps = normalizeCipherList(
    extractPropValue(properties, ["trunk_access_acl_allowList"])
  );
  const inboundTerminationUri = extractStringProp(properties, ["trunk_sip_termination_uri"]);
  const siteId = typeof siteRecord?.id === "string" ? siteRecord.id : null;
  const siteName = typeof siteRecord?.name === "string" ? siteRecord.name : null;
  const protocol = extractStringProp(properties, ["trunk_protocol"]);
  const variant = extractStringProp(properties, ["trunk_transport_protocolVariant"]);
  const transport =
    protocol && variant
      ? `${protocol.toUpperCase()} / ${variant.toUpperCase()}`
      : (variant?.toUpperCase() ?? protocol?.toUpperCase() ?? null);
  const maxCallRate = extractStringProp(properties, ["trunk_maxCallRate"]);
  const terminationFqdn = extractStringProp(properties, ["trunk_routing_outbound_termination_fqdn"]);
  const preferredCodecs = normalizeCipherList(
    extractPropValue(properties, ["trunk_media_codec"])
  );
  return {
    sipServers,
    aclAllowIps,
    inboundTerminationUri,
    siteId,
    siteName,
    transport,
    maxCallRate,
    terminationFqdn,
    preferredCodecs
  };
}

function extractMaxConcurrentCalls(properties: Record<string, unknown> | undefined): number | null {
  const raw = extractPropValue(properties, ["trunk_maxCalls_trunkbase", "maxCalls"]);
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  return null;
}

async function getTrunkMetrics(
  organizationId: string,
  trunkId: string,
  signal?: AbortSignal
): Promise<{ inboundCalls: number | null; outboundCalls: number | null; qosMismatchCount: number | null }> {
  try {
    const body = await genesysRequest<{
      calls?: { inboundCallCount?: number; outboundCallCount?: number };
      qos?: { mismatchCount?: number };
    }>(organizationId, `/api/v2/telephony/providers/edges/trunks/${encodeURIComponent(trunkId)}/metrics`, { signal });
    return {
      inboundCalls: typeof body.calls?.inboundCallCount === "number" ? body.calls.inboundCallCount : null,
      outboundCalls: typeof body.calls?.outboundCallCount === "number" ? body.calls.outboundCallCount : null,
      qosMismatchCount: typeof body.qos?.mismatchCount === "number" ? body.qos.mismatchCount : null
    };
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 403 || error.statusCode === 404)) {
      return { inboundCalls: null, outboundCalls: null, qosMismatchCount: null };
    }
    throw error;
  }
}

function normalizeCipherList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return value.split(/[,\s]+/).map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

function findPropertyCaseInsensitive(properties: Record<string, unknown>, candidates: string[]): unknown {
  const entries = Object.entries(properties);
  for (const candidate of candidates) {
    const exact = entries.find(([key]) => key === candidate);
    if (exact) return exact[1];

    const normalizedCandidate = candidate.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
    const match = entries.find(
      ([key]) => key.toLocaleLowerCase().replace(/[^a-z0-9]/g, "") === normalizedCandidate
    );
    if (match) return match[1];
  }

  for (const [key, value] of entries) {
    if (/srtp.*cipher/i.test(key) || /cipher.*srtp/i.test(key)) return value;
  }
  return undefined;
}

function extractCipherValue(property: unknown): { suites: string[]; inherited: boolean } {
  if (!property || typeof property !== "object") return { suites: [], inherited: false };
  const record = property as Record<string, unknown>;
  const value = record.value as Record<string, unknown> | undefined;
  const instance = normalizeCipherList(value?.instance);
  if (instance.length) return { suites: instance, inherited: false };

  const fallback = normalizeCipherList(value?.default);
  if (fallback.length) return { suites: fallback, inherited: true };
  return { suites: [], inherited: false };
}

async function listTrunkBaseSettingsCached(
  organizationId: string,
  signal?: AbortSignal
): Promise<Record<string, unknown>[]> {
  const cached = trunkBaseListCache.get(organizationId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.bases;
  }

  const existing = inFlightTrunkBases.get(organizationId);
  if (existing) {
    return existing;
  }

  const pending = (async () => {
    const baseEntities: Record<string, unknown>[] = [];
    let basePage = 1;
    do {
      const body = await genesysRequest<{
        entities?: Record<string, unknown>[];
        pageCount?: number;
      }>(
        organizationId,
        `/api/v2/telephony/providers/edges/trunkbasesettings?pageSize=100&pageNumber=${basePage}`,
        { signal }
      );
      baseEntities.push(...(body.entities ?? []));
      if (!body.pageCount || body.pageCount <= basePage) break;
      basePage++;
    } while (basePage <= 20);

    const activeBases = baseEntities.filter((base) => base.state !== "deleted");
    if (!signal?.aborted) {
      trunkBaseListCache.set(organizationId, {
        expiresAt: Date.now() + TRUNK_BASE_CACHE_TTL_MS,
        bases: activeBases
      });
    }
    return activeBases;
  })().finally(() => {
    if (inFlightTrunkBases.get(organizationId) === pending) {
      inFlightTrunkBases.delete(organizationId);
    }
  });

  inFlightTrunkBases.set(organizationId, pending);
  return pending;
}

async function getTrunkBase(
  organizationId: string,
  trunkBaseId: string,
  signal?: AbortSignal
): Promise<Record<string, unknown> | null> {
  const cachedList = trunkBaseListCache.get(organizationId);
  if (cachedList && cachedList.expiresAt > Date.now()) {
    const found = cachedList.bases.find((base) => String(base.id ?? "") === trunkBaseId);
    if (found) return found;
  }

  try {
    return await genesysRequest<Record<string, unknown>>(
      organizationId,
      `/api/v2/telephony/providers/edges/trunkbasesettings/${encodeURIComponent(trunkBaseId)}`,
      { signal }
    );
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 404) return null;
    throw error;
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      const item = items[current];
      if (item !== undefined) {
        results[current] = await fn(item);
      }
    }
  });
  await Promise.all(workers);
  return results;
}

function mapTrunkBaseFallback(base: Record<string, unknown>): SrtpCipherTrunk {
  const properties = base.properties as Record<string, unknown> | undefined;
  let suites: string[] = [];
  let inherited = false;
  if (properties) {
    const property = findPropertyCaseInsensitive(properties, [
      "trunk_media_srtpCipherSuites",
      "trunkMediaSrtpCipherSuites",
      "srtpCipherSuites",
      "prioritizedSrtpCipherSuites"
    ]);
    const extracted = extractCipherValue(property);
    suites = extracted.suites;
    inherited = extracted.inherited;
  }
  const baseId = String(base.id ?? "");
  const baseName = typeof base.name === "string" ? base.name : "";
  return {
    trunkId: baseId,
    trunkName: baseName,
    trunkType: typeof base.trunkType === "string" ? base.trunkType : null,
    trunkBaseId: baseId || null,
    trunkBaseName: baseName || null,
    prioritizedSrtpCipherSuites: suites,
    inherited,
    source: "Genesys Cloud",
    inService: base.state === "active",
    enabled: base.enabled !== false,
    connected: null,
    inboundCalls: null,
    outboundCalls: null,
    maxConcurrentCalls: extractMaxConcurrentCalls(properties),
    qosMismatchCount: null,
    ...extractTrunkMetadata(properties, base.site as Record<string, unknown> | undefined)
  };
}

export async function listGenesysTrunksWithSrtp(
  organizationId: string,
  trunkId?: string,
  signal?: AbortSignal
): Promise<SrtpCipherTrunk[]> {
  const allEntities: Record<string, unknown>[] = [];
  let pageNumber = 1;

  do {
    const body = await genesysRequest<{
      entities?: Record<string, unknown>[];
      pageCount?: number;
    }>(organizationId, `/api/v2/telephony/providers/edges/trunks?pageSize=100&pageNumber=${pageNumber}`, {
      signal
    });
    allEntities.push(...(body.entities ?? []));
    if (!body.pageCount || body.pageCount <= pageNumber) break;
    pageNumber++;
  } while (pageNumber <= 20);

  const activeEntities = allEntities.filter((trunk) => trunk.state !== "deleted");

  // BYOC Cloud / Cloud Media orgs often have 0 per-Edge external trunk instances in /trunks
  // while defining their active SIP/SRTP trunks in /trunkbasesettings.
  if (activeEntities.length === 0 && !trunkId) {
    const bases = await listTrunkBaseSettingsCached(organizationId, signal);
    return bases.map(mapTrunkBaseFallback);
  }

  const selected = trunkId ? activeEntities.filter((trunk) => trunk.id === trunkId) : activeEntities;

  const uniqueBaseIds = [
    ...new Set(
      selected
        .map((trunk) => (trunk.trunkBase as Record<string, unknown> | undefined)?.id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    )
  ];

  // Populate cache once when querying many trunk bases to avoid N+1 HTTP bursts every refresh
  const trunkBaseMap = new Map<string, Record<string, unknown> | null>();
  let externalBasesFromSettings: SrtpCipherTrunk[] = [];
  if (uniqueBaseIds.length > 2 || !activeEntities.some((trunk) => trunk.trunkType === "EXTERNAL")) {
    const bases = await listTrunkBaseSettingsCached(organizationId, signal);
    for (const base of bases) {
      const id = String(base.id ?? "");
      if (id) trunkBaseMap.set(id, base);
    }
    if (!trunkId && !activeEntities.some((trunk) => trunk.trunkType === "EXTERNAL")) {
      externalBasesFromSettings = bases
        .filter((base) => base.trunkType === "EXTERNAL")
        .map(mapTrunkBaseFallback);
    }
  }

  const missingBaseIds = uniqueBaseIds.filter((baseId) => !trunkBaseMap.has(baseId));
  if (missingBaseIds.length > 0) {
    await mapWithConcurrency(missingBaseIds, 5, async (baseId) => {
      const base = await getTrunkBase(organizationId, baseId, signal);
      trunkBaseMap.set(baseId, base);
    });
  }

  const externalTrunkIds = selected
    .filter((trunk) => trunk.trunkType === "EXTERNAL" && typeof trunk.id === "string" && trunk.id.length > 0)
    .map((trunk) => String(trunk.id));

  const trunkMetricsMap = new Map<
    string,
    { inboundCalls: number | null; outboundCalls: number | null; qosMismatchCount: number | null }
  >();
  await mapWithConcurrency(externalTrunkIds, 5, async (id) => {
    const metrics = await getTrunkMetrics(organizationId, id, signal);
    trunkMetricsMap.set(id, metrics);
  });

  const mappedTrunks: SrtpCipherTrunk[] = selected.map((trunk): SrtpCipherTrunk => {
    const trunkBase = trunk.trunkBase as Record<string, unknown> | undefined;
    const trunkBaseId = typeof trunkBase?.id === "string" ? trunkBase.id : null;
    const baseRecord = trunkBaseId ? (trunkBaseMap.get(trunkBaseId) ?? null) : null;
    const properties = baseRecord?.properties as Record<string, unknown> | undefined;
    let suites: string[] = [];
    let inherited = false;

    if (properties) {
      const property = findPropertyCaseInsensitive(properties, [
        "trunk_media_srtpCipherSuites",
        "trunkMediaSrtpCipherSuites",
        "srtpCipherSuites",
        "prioritizedSrtpCipherSuites"
      ]);
      const extracted = extractCipherValue(property);
      suites = extracted.suites;
      inherited = extracted.inherited;
    }

    const trunkBaseName =
      typeof trunkBase?.name === "string"
        ? trunkBase.name
        : typeof baseRecord?.name === "string"
          ? baseRecord.name
          : null;

    const currentTrunkId = String(trunk.id ?? "");
    const metrics = trunkMetricsMap.get(currentTrunkId);
    const connectedStatus = trunk.connectedStatus as Record<string, unknown> | undefined;
    return {
      trunkId: currentTrunkId,
      trunkName: typeof trunk.name === "string" ? trunk.name : "",
      trunkType: typeof trunk.trunkType === "string" ? trunk.trunkType : null,
      trunkBaseId,
      trunkBaseName,
      prioritizedSrtpCipherSuites: suites,
      inherited,
      source: "Genesys Cloud",
      inService: trunk.inService === true,
      enabled: trunk.enabled === true,
      connected: typeof connectedStatus?.connected === "boolean" ? connectedStatus.connected : null,
      inboundCalls: metrics?.inboundCalls ?? null,
      outboundCalls: metrics?.outboundCalls ?? null,
      maxConcurrentCalls: extractMaxConcurrentCalls(properties),
      qosMismatchCount: metrics?.qosMismatchCount ?? null,
      ...extractTrunkMetadata(
        properties,
        (trunk.site as Record<string, unknown> | undefined) ??
          (baseRecord?.site as Record<string, unknown> | undefined)
      )
    };
  });

  return [...mappedTrunks, ...externalBasesFromSettings];
}
