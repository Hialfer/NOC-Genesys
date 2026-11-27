import { X509Certificate } from "node:crypto";
import { AppError } from "../errors/app-error.js";
import { genesysRequest } from "./genesys-client.js";

export interface CertificateAuthoritySummary {
  id: string;
  name: string;
  state: string;
  subject: string | null;
  issuer: string | null;
  validFrom: string | null;
  expirationDate: string | null;
  daysRemaining: number | null;
  severity: "Operativo" | "Advertencia" | "Urgente" | "Expirado" | "Sin datos";
  source: "Genesys Cloud";
}

interface CertCacheEntry {
  expiresAt: number;
  data?: CertificateAuthoritySummary[];
  forbiddenMessage?: string;
}

const CERT_CACHE_TTL_MS = 5 * 60_000;
const certCache = new Map<string, CertCacheEntry>();
const inFlightCerts = new Map<string, Promise<CertificateAuthoritySummary[]>>();

function expirationSeverity(expirationDate: string | null): {
  severity: CertificateAuthoritySummary["severity"];
  daysRemaining: number | null;
} {
  if (!expirationDate) return { severity: "Sin datos", daysRemaining: null };
  const expiration = new Date(expirationDate);
  if (Number.isNaN(expiration.getTime())) return { severity: "Sin datos", daysRemaining: null };

  const millisecondsRemaining = expiration.getTime() - Date.now();
  const daysRemaining = Math.ceil(millisecondsRemaining / 86_400_000);
  if (daysRemaining < 0) return { severity: "Expirado", daysRemaining };
  if (daysRemaining <= 15) return { severity: "Urgente", daysRemaining };
  if (daysRemaining <= 20) return { severity: "Advertencia", daysRemaining };
  return { severity: "Operativo", daysRemaining };
}

export async function listCertificateAuthorities(organizationId: string): Promise<CertificateAuthoritySummary[]> {
  const cached = certCache.get(organizationId);
  if (cached && cached.expiresAt > Date.now()) {
    if (cached.forbiddenMessage) {
      throw new AppError(cached.forbiddenMessage, 403, "GENESYS_FORBIDDEN");
    }
    if (cached.data) return cached.data;
  }

  const pending = inFlightCerts.get(organizationId);
  if (pending) return pending;

  const task = (async () => {
    const entities: Record<string, unknown>[] = [];
    let pageNumber = 1;

    try {
      do {
        const body = await genesysRequest<{
          entities?: Record<string, unknown>[];
          pageCount?: number;
        }>(
          organizationId,
          `/api/v2/telephony/providers/edges/certificateauthorities?pageSize=100&pageNumber=${pageNumber}`
        );
        entities.push(...(body.entities ?? []));
        if (!body.pageCount || body.pageCount <= pageNumber) break;
        pageNumber++;
      } while (pageNumber <= 20);
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 403) {
        const message = "El OAuth no tiene permisos para consultar Certificate Authorities.";
        certCache.set(organizationId, {
          expiresAt: Date.now() + CERT_CACHE_TTL_MS,
          forbiddenMessage: message
        });
        throw new AppError(message, 403, "GENESYS_FORBIDDEN");
      }
      throw error;
    }

    const mapped: CertificateAuthoritySummary[] = entities.map((entity) => {
      let subject: string | null = null;
      let issuer: string | null = null;
      let validFrom: string | null = null;
      let expirationDate: string | null = null;

      if (typeof entity.certificate === "string" && entity.certificate.trim()) {
        try {
          const certificate = new X509Certificate(entity.certificate);
          subject = certificate.subject || null;
          issuer = certificate.issuer || null;
          validFrom = certificate.validFrom ? new Date(certificate.validFrom).toISOString() : null;
          expirationDate = certificate.validTo ? new Date(certificate.validTo).toISOString() : null;
        } catch {
          // El nombre y estado siguen disponibles aunque el PEM no pueda decodificarse.
        }
      }

      const status = expirationSeverity(expirationDate);
      return {
        id: String(entity.id ?? ""),
        name: typeof entity.name === "string" ? entity.name : "Certificado sin nombre",
        state: typeof entity.state === "string" ? entity.state : "Desconocido",
        subject,
        issuer,
        validFrom,
        expirationDate,
        daysRemaining: status.daysRemaining,
        severity: status.severity,
        source: "Genesys Cloud"
      };
    });

    certCache.set(organizationId, {
      expiresAt: Date.now() + CERT_CACHE_TTL_MS,
      data: mapped
    });
    return mapped;
  })().finally(() => {
    if (inFlightCerts.get(organizationId) === task) {
      inFlightCerts.delete(organizationId);
    }
  });

  inFlightCerts.set(organizationId, task);
  return task;
}
