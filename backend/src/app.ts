import cors from "cors";
import express from "express";
import { config } from "./config/env.js";
import { errorHandler } from "./middleware/error-handler.js";
import { apiAuthMiddleware, apiRateLimiter, securityHeaders } from "./middleware/security.js";
import { apiRouter } from "./routes/api-routes.js";

export const app = express();

app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(securityHeaders);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        if (config.NODE_ENV === "production") {
          callback(new Error("Cabecera Origin requerida en producción."));
          return;
        }
        callback(null, true);
        return;
      }
      if (
        config.corsOrigins.includes(origin) ||
        (config.NODE_ENV !== "production" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin))
      ) {
        callback(null, true);
        return;
      }
      callback(new Error("Origen no permitido por CORS."));
    }
  })
);
app.use(express.json({ limit: "64kb" }));
app.use("/api", apiRateLimiter, apiAuthMiddleware, apiRouter);
app.use((_req, res) => {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Ruta no encontrada." } });
});
app.use(errorHandler);
