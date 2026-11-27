import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { config } from "../config/env.js";

interface RateBucket {
  resetAt: number;
  count: number;
}

const RATE_WINDOW_MS = 60_000;
const buckets = new Map<string, RateBucket>();

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  next();
};

export const apiRateLimiter: RequestHandler = (req, res, next) => {
  const now = Date.now();
  if (buckets.size > 1000) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }

  const clientKey = req.ip || req.socket.remoteAddress || "unknown";
  const current = buckets.get(clientKey);
  if (!current || current.resetAt <= now) {
    buckets.set(clientKey, { resetAt: now + RATE_WINDOW_MS, count: 1 });
    next();
    return;
  }

  current.count++;
  if (current.count > config.RATE_LIMIT_MAX_PER_MINUTE) {
    const retryAfterSeconds = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    res.setHeader("Retry-After", String(retryAfterSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Demasiadas solicitudes hacia la API del NOC. Intenta en unos segundos."
      }
    });
    return;
  }

  next();
};

export const apiAuthMiddleware: RequestHandler = (req, res, next) => {
  if (req.path === "/health") {
    next();
    return;
  }

  const configuredToken = config.nocApiToken;
  if (!configuredToken) {
    next();
    return;
  }

  const authHeader = req.header("authorization");
  const bearerToken =
    authHeader && authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : undefined;
  const apiKeyHeader = req.header("x-api-key")?.trim();
  const provided = bearerToken || apiKeyHeader;

  if (!provided) {
    res.status(401).json({
      error: {
        code: "AUTH_REQUIRED",
        message: "Se requiere token de acceso (Authorization Bearer o X-API-Key)."
      }
    });
    return;
  }

  const isMatch = timingSafeEqual(sha256(provided), sha256(configuredToken));
  if (!isMatch) {
    res.status(401).json({
      error: {
        code: "AUTH_INVALID",
        message: "El token de acceso proporcionado no es válido."
      }
    });
    return;
  }

  next();
};
