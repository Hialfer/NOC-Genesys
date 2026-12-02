import { AppError } from "../errors/app-error.js";
import { recordCall } from "./api-telemetry.js";
import { getOrganizationCredentials, isValidGenesysRegion } from "./organization-service.js";

export interface GenesysAuthToken {
  token: string;
  region: string;
  expiresAt: number;
  expiresInSeconds: number | null;
}

export interface GenesysRequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  timeoutMs?: number;
  retryOn429?: boolean;
  allowStatuses?: number[];
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 12_000;
const tokenCache = new Map<string, GenesysAuthToken>();
const inFlightTokens = new Map<string, Promise<GenesysAuthToken>>();

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new AppError("La consulta fue cancelada.", 499, "REQUEST_ABORTED"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AppError("La consulta fue cancelada.", 499, "REQUEST_ABORTED"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

function combineSignals(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return externalSignal ? AbortSignal.any([timeoutSignal, externalSignal]) : timeoutSignal;
}

async function fetchNewToken(organizationId: string, cacheKey: string): Promise<GenesysAuthToken> {
  const credentials = await getOrganizationCredentials(organizationId);
  if (!credentials) {
    throw new AppError(
      "Esta organización no tiene credenciales OAuth configuradas para Genesys Cloud.",
      400,
      "GENESYS_CREDENTIALS_NOT_FOUND"
    );
  }
  if (!isValidGenesysRegion(credentials.region)) {
    throw new AppError(
      `La región '${credentials.region}' no es un dominio válido de Genesys Cloud.`,
      400,
      "INVALID_GENESYS_REGION"
    );
  }

  const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64");
  const t0 = Date.now();
  let response: Response;
  try {
    response = await fetch(`https://login.${credentials.region}/oauth/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: "grant_type=client_credentials",
      signal: combineSignals(DEFAULT_TIMEOUT_MS)
    });
  } catch (error) {
    const timedOut = isTimeoutError(error);
    recordCall(organizationId, Date.now() - t0, timedOut ? 504 : 500, timedOut);
    if (timedOut) {
      throw new AppError("Tiempo de espera agotado al autenticar con Genesys Cloud.", 504, "GENESYS_TIMEOUT");
    }
    throw new AppError("Error de red al autenticar con Genesys Cloud.", 502, "GENESYS_NETWORK_ERROR");
  }

  recordCall(organizationId, Date.now() - t0, response.status);

  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new AppError(
      "Genesys Cloud rechazó las credenciales OAuth de la organización.",
      401,
      "GENESYS_AUTH_ERROR"
    );
  }
  if (response.status === 429) {
    throw new AppError("Genesys Cloud aplicó rate limit en OAuth.", 429, "GENESYS_RATE_LIMIT");
  }
  if (!response.ok) {
    throw new AppError(
      `Genesys Cloud devolvió HTTP ${response.status} al solicitar el token.`,
      response.status,
      "GENESYS_TOKEN_ERROR"
    );
  }

  const body = (await response.json()) as { access_token: string; expires_in?: number };
  const expiresInSeconds = typeof body.expires_in === "number" ? body.expires_in : null;
  const entry: GenesysAuthToken = {
    token: body.access_token,
    region: credentials.region,
    expiresAt: Date.now() + (expiresInSeconds ?? 3600) * 1000,
    expiresInSeconds
  };
  tokenCache.set(cacheKey, entry);
  return entry;
}

export async function getGenesysAuth(organizationId: string, forceRefresh = false): Promise<GenesysAuthToken> {
  const credentials = await getOrganizationCredentials(organizationId);
  if (!credentials) {
    throw new AppError(
      "Esta organización no tiene credenciales OAuth configuradas para Genesys Cloud.",
      400,
      "GENESYS_CREDENTIALS_NOT_FOUND"
    );
  }
  if (!isValidGenesysRegion(credentials.region)) {
    throw new AppError(
      `La región '${credentials.region}' no es un dominio válido de Genesys Cloud.`,
      400,
      "INVALID_GENESYS_REGION"
    );
  }

  const cacheKey = `${organizationId}:${credentials.region}`;
  if (forceRefresh) {
    tokenCache.delete(cacheKey);
  } else {
    const cached = tokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 30_000) {
      return cached;
    }
  }

  const existingPromise = inFlightTokens.get(cacheKey);
  if (existingPromise && !forceRefresh) {
    return existingPromise;
  }

  const pending = fetchNewToken(organizationId, cacheKey).finally(() => {
    if (inFlightTokens.get(cacheKey) === pending) {
      inFlightTokens.delete(cacheKey);
    }
  });
  inFlightTokens.set(cacheKey, pending);
  return pending;
}

export async function genesysRequest<T>(
  organizationId: string,
  pathOrUrlTemplate: string,
  options: GenesysRequestOptions = {},
  attempt = 0,
  forceRefreshAuth = false
): Promise<T> {
  const auth = await getGenesysAuth(organizationId, forceRefreshAuth);
  const url = pathOrUrlTemplate.startsWith("https://")
    ? pathOrUrlTemplate.replace("{region}", auth.region)
    : `https://api.${auth.region}${pathOrUrlTemplate.startsWith("/") ? "" : "/"}${pathOrUrlTemplate}`;

  const method = options.method ?? "GET";
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.token}`,
    Accept: "application/json"
  };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (options.signal?.aborted) {
    throw new AppError("La consulta fue cancelada por el cliente.", 499, "REQUEST_ABORTED");
  }
  const t0 = Date.now();
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body,
      signal: combineSignals(timeoutMs, options.signal)
    });
  } catch (error) {
    if (options.signal?.aborted) {
      throw new AppError("La consulta fue cancelada por el cliente.", 499, "REQUEST_ABORTED");
    }
    const timedOut = isTimeoutError(error);
    recordCall(organizationId, Date.now() - t0, timedOut ? 504 : 500, timedOut);
    if (timedOut) {
      throw new AppError("Tiempo de espera agotado consultando Genesys Cloud.", 504, "GENESYS_TIMEOUT");
    }
    throw new AppError("Error de red consultando Genesys Cloud.", 502, "GENESYS_NETWORK_ERROR");
  }

  recordCall(organizationId, Date.now() - t0, response.status);

  if (response.status === 401 && attempt === 0) {
    return genesysRequest<T>(organizationId, pathOrUrlTemplate, options, 1, true);
  }

  if (response.status === 429 && options.retryOn429 !== false && attempt < 2) {
    const retryAfter = Number(response.headers.get("retry-after") ?? "1");
    const delaySec = Number.isFinite(retryAfter) ? Math.min(Math.max(retryAfter, 1), 15) : 2;
    await sleep(delaySec * 1000, options.signal);
    return genesysRequest<T>(organizationId, pathOrUrlTemplate, options, attempt + 1, false);
  }

  if (options.allowStatuses?.includes(response.status)) {
    const text = await response.text().catch(() => "");
    if (!text.trim()) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return {} as T;
    }
  }

  if (!response.ok) {
    if (response.status === 401) {
      throw new AppError("La sesión OAuth con Genesys Cloud expiró o es inválida.", 401, "GENESYS_AUTH_ERROR");
    }
    if (response.status === 403) {
      throw new AppError("El cliente OAuth no tiene permisos para este recurso.", 403, "GENESYS_FORBIDDEN");
    }
    if (response.status === 404) {
      throw new AppError("Recurso no encontrado en Genesys Cloud.", 404, "GENESYS_NOT_FOUND");
    }
    if (response.status === 429) {
      throw new AppError("Genesys Cloud aplicó el límite de solicitudes.", 429, "GENESYS_RATE_LIMIT");
    }
    let detailMessage = "";
    try {
      const errText = await response.text();
      if (errText.trim()) {
        const parsedErr = JSON.parse(errText) as { message?: unknown };
        if (typeof parsedErr.message === "string" && parsedErr.message.trim()) {
          detailMessage = `: ${parsedErr.message.trim().slice(0, 220)}`;
        }
      }
    } catch {
      // Ignora si el cuerpo de error no es JSON legible.
    }
    throw new AppError(
      `Genesys Cloud devolvió HTTP ${response.status}${detailMessage}`,
      response.status,
      "GENESYS_HTTP_ERROR"
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text.trim()) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}
