import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import { config } from "../config/env.js";
import { AppError } from "../errors/app-error.js";
import type { Organization } from "../types/organization.js";

const GENESYS_REGION_PATTERN =
  /^([a-z0-9-]+\.)?(mypurecloud\.(com|ie|de|jp|com\.au)|pure\.cloud|genesys\.cloud|us-gov-pure\.cloud)$/i;

const recordSchema = z
  .object({
    id: z.string().trim().min(1, "id es obligatorio"),
    nombre: z.string().trim().min(1, "nombre es obligatorio"),
    region: z.string().trim().min(1, "region es obligatorio"),
    ambiente: z.string().trim().min(1, "ambiente o entorno es obligatorio"),
    estadoBase: z.string().trim().optional(),
    notas: z.string().trim().optional(),
    clientId: z.string().optional(),
    clientSecret: z.string().optional(),
    credentialRef: z.string().optional(),
    credencialRef: z.string().optional(),
    clientSecretEnv: z.string().optional()
  })
  .passthrough();

export interface OrganizationCredentials {
  clientId: string;
  clientSecret: string;
  region: string;
}

interface LoadedCatalog {
  organizations: Organization[];
  credentialsById: Map<string, OrganizationCredentials>;
  expiresAt: number;
}

const CATALOG_CACHE_TTL_MS = 5_000;
let catalogCache: LoadedCatalog | null = null;
let inFlightLoad: Promise<LoadedCatalog> | null = null;

export function isValidGenesysRegion(region: string): boolean {
  const trimmed = region.trim();
  if (!trimmed || trimmed.length > 100) return false;
  return GENESYS_REGION_PATTERN.test(trimmed);
}

export function slugifyOrganizationName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveClientSecret(rawSecret?: string, clientSecretEnv?: string): string | undefined {
  const envName = clientSecretEnv?.trim();
  if (envName) {
    const fromEnv = process.env[envName]?.trim();
    if (fromEnv) return fromEnv;
  }
  const direct = rawSecret?.trim();
  return direct || undefined;
}

function parseEntry(
  value: unknown,
  index: number
): { organization: Organization; credentials?: OrganizationCredentials } {
  if (!isRecord(value)) {
    throw new AppError(`El registro ${index + 1} debe ser un objeto.`, 400, "INVALID_RECORD");
  }

  const normalized = {
    ...value,
    ambiente: value.ambiente ?? value.entorno
  };
  const result = recordSchema.safeParse(normalized);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new AppError(`Estructura inválida en el registro ${index + 1}: ${details}`, 400, "INVALID_SCHEMA");
  }

  const data = result.data;
  const resolvedSecret = resolveClientSecret(data.clientSecret, data.clientSecretEnv);
  const resolvedClientId = data.clientId?.trim();
  const hasCredentials = Boolean(resolvedClientId && resolvedSecret);

  const organization: Organization = {
    id: data.id,
    nombre: data.nombre,
    region: data.region,
    ambiente: data.ambiente,
    ...(data.estadoBase ? { estadoBase: data.estadoBase } : {}),
    ...(data.notas ? { notas: data.notas } : {}),
    credentialConfigured: Boolean(
      hasCredentials || data.credentialRef?.trim() || data.credencialRef?.trim() || data.clientSecretEnv?.trim()
    )
  };

  const credentials =
    resolvedClientId && resolvedSecret
      ? {
          clientId: resolvedClientId,
          clientSecret: resolvedSecret,
          region: data.region
        }
      : undefined;

  return { organization, credentials };
}

async function findStructuredSourceFile(): Promise<string | null> {
  if (config.organizationsFile) {
    return config.organizationsFile;
  }

  for (const filename of ["organizaciones.json", "organizaciones.csv"]) {
    const candidate = path.join(config.organizationsDir, filename);
    try {
      await readFile(candidate);
      return candidate;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new AppError(`No se pudo leer el archivo de organizaciones: ${candidate}`, 500, "FILE_READ_ERROR");
      }
    }
  }
  return null;
}

async function readTxtDirectoryRecords(): Promise<unknown[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(config.organizationsDir, { withFileTypes: true });
  } catch {
    throw new AppError(
      `No se pudo leer la carpeta de organizaciones: ${config.organizationsDir}`,
      500,
      "DIRECTORY_READ_ERROR"
    );
  }

  const files = entries
    .filter((entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === ".txt")
    .sort((left, right) => left.name.localeCompare(right.name, "es"));

  if (files.length === 0) {
    throw new AppError(
      `No se encontraron archivos .txt en ${config.organizationsDir}.`,
      404,
      "ORGANIZATIONS_FILE_NOT_FOUND"
    );
  }

  const records: unknown[] = [];
  for (const file of files) {
    const filePath = path.join(config.organizationsDir, file.name);
    try {
      const contents = await readFile(filePath, "utf8");
      if (!contents.trim()) {
        console.warn(`[organizaciones] Archivo vacío omitido: ${file.name}`);
        continue;
      }

      const values: Record<string, string> = {};
      for (const rawLine of contents.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const separator = line.indexOf("=");
        if (separator > 0) {
          const key = line.slice(0, separator).trim();
          values[key] = line.slice(separator + 1).trim();
        }
      }

      const nombre = values.nombre?.trim();
      if (!nombre) {
        console.warn(`[organizaciones] Archivo '${file.name}' omitido: falta el campo nombre.`);
        continue;
      }

      const id = values.id?.trim() || slugifyOrganizationName(nombre);
      if (!id) {
        console.warn(`[organizaciones] Archivo '${file.name}' omitido: no se pudo derivar id.`);
        continue;
      }

      records.push({
        id,
        nombre,
        region: values.region?.trim() || "No especificada",
        ambiente: values.ambiente?.trim() || values.entorno?.trim() || "Producción",
        estadoBase: values.estadoBase?.trim() || undefined,
        notas: values.notas?.trim() || undefined,
        clientId: values.clientId,
        clientSecret: values.clientSecret,
        credentialRef: values.credentialRef,
        credencialRef: values.credencialRef,
        clientSecretEnv: values.clientSecretEnv
      });
    } catch (error) {
      console.warn(`[organizaciones] Error leyendo '${file.name}':`, error);
    }
  }

  if (records.length === 0) {
    throw new AppError(
      `Ningún archivo .txt en ${config.organizationsDir} contiene una organización válida.`,
      400,
      "NO_ORGANIZATIONS"
    );
  }

  return records;
}

async function readStructuredRecords(filePath: string): Promise<unknown[]> {
  let contents: string;
  try {
    contents = await readFile(filePath, "utf8");
  } catch {
    throw new AppError(`No se pudo leer el archivo de organizaciones: ${filePath}`, 500, "FILE_READ_ERROR");
  }

  if (!contents.trim()) {
    throw new AppError(`El archivo de organizaciones está vacío: ${filePath}`, 400, "EMPTY_FILE");
  }

  let records: unknown;
  try {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === ".json") {
      const parsed: unknown = JSON.parse(contents);
      records = Array.isArray(parsed)
        ? parsed
        : isRecord(parsed) && Array.isArray(parsed.organizaciones)
          ? parsed.organizaciones
          : undefined;
      if (!records) {
        throw new AppError(
          "El JSON debe ser un arreglo o contener un arreglo 'organizaciones'.",
          400,
          "INVALID_JSON_SHAPE"
        );
      }
    } else if (ext === ".csv") {
      records = parse(contents, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        bom: true,
        relax_column_count: false
      }) as unknown[];
    } else {
      throw new AppError("El archivo debe tener extensión .json o .csv.", 400, "UNSUPPORTED_FILE_TYPE");
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      `Formato de archivo inválido (${path.basename(filePath)}): ${error instanceof Error ? error.message : "error desconocido"}`,
      400,
      "INVALID_FILE_FORMAT"
    );
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new AppError("El archivo no contiene organizaciones.", 400, "NO_ORGANIZATIONS");
  }

  return records;
}

async function loadCatalog(): Promise<LoadedCatalog> {
  const now = Date.now();
  if (catalogCache && catalogCache.expiresAt > now) {
    return catalogCache;
  }
  if (inFlightLoad) {
    return inFlightLoad;
  }

  inFlightLoad = (async () => {
    const structuredFile = await findStructuredSourceFile();
    const rawRecords = structuredFile
      ? await readStructuredRecords(structuredFile)
      : await readTxtDirectoryRecords();

    const organizations: Organization[] = [];
    const credentialsById = new Map<string, OrganizationCredentials>();
    const ids = new Set<string>();

    for (let index = 0; index < rawRecords.length; index++) {
      const { organization, credentials } = parseEntry(rawRecords[index], index);
      if (ids.has(organization.id)) {
        if (!structuredFile) {
          console.warn(`[organizaciones] ID duplicado omitido en directorio .txt: '${organization.id}'`);
          continue;
        }
        throw new AppError(`El id '${organization.id}' está duplicado.`, 400, "DUPLICATE_ID");
      }
      ids.add(organization.id);
      organizations.push(organization);
      if (credentials) {
        credentialsById.set(organization.id, credentials);
      }
    }

    const loaded: LoadedCatalog = {
      organizations,
      credentialsById,
      expiresAt: Date.now() + CATALOG_CACHE_TTL_MS
    };
    catalogCache = loaded;
    return loaded;
  })().finally(() => {
    inFlightLoad = null;
  });

  return inFlightLoad;
}

export function invalidateOrganizationCatalogCache(): void {
  catalogCache = null;
}

export async function listOrganizations(filters: { search?: string; region?: string }): Promise<Organization[]> {
  const { organizations } = await loadCatalog();
  const search = filters.search?.trim().toLocaleLowerCase();
  const region = filters.region?.trim().toLocaleLowerCase();
  return organizations.filter(
    (organization) =>
      (!search || organization.nombre.toLocaleLowerCase().includes(search)) &&
      (!region || organization.region.toLocaleLowerCase() === region)
  );
}

export async function getOrganizationById(id: string): Promise<Organization | undefined> {
  const { organizations } = await loadCatalog();
  return organizations.find((organization) => organization.id === id);
}

export async function getOrganizationCredentials(id: string): Promise<OrganizationCredentials | undefined> {
  const { credentialsById } = await loadCatalog();
  return credentialsById.get(id);
}
