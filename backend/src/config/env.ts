import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), "..", ".env") });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://127.0.0.1:5173"),
  ORGANIZATIONS_DIR: z.string().default("C:\\Proyectos\\organizaciones"),
  ORGANIZATIONS_FILE: z.string().optional(),
  RUNBOOKS_FILE: z.string().optional(),
  MONITORING_REFRESH_SECONDS: z.coerce.number().int().min(5).max(3600).default(15),
  NOC_API_TOKEN: z.string().trim().optional(),
  RATE_LIMIT_MAX_PER_MINUTE: z.coerce.number().int().min(10).max(5000).default(180),
  MASK_PII: z.enum(["true", "false"]).default("false")
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`Configuración de entorno inválida: ${parsed.error.message}`);
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
const nocApiToken = parsed.data.NOC_API_TOKEN ? parsed.data.NOC_API_TOKEN : undefined;

if (!LOOPBACK_HOSTS.has(parsed.data.HOST) && !nocApiToken) {
  throw new Error(
    `Seguridad: HOST='${parsed.data.HOST}' expone la API fuera de loopback sin NOC_API_TOKEN configurado.`
  );
}

export const config = {
  ...parsed.data,
  organizationsDir: path.resolve(parsed.data.ORGANIZATIONS_DIR),
  organizationsFile: parsed.data.ORGANIZATIONS_FILE
    ? path.resolve(parsed.data.ORGANIZATIONS_FILE)
    : undefined,
  runbooksFile: parsed.data.RUNBOOKS_FILE
    ? path.resolve(parsed.data.RUNBOOKS_FILE)
    : undefined,
  corsOrigins: parsed.data.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean),
  nocApiToken,
  maskPii: parsed.data.MASK_PII === "true"
};
