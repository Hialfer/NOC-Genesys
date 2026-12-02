import type { ErrorRequestHandler } from "express";
import { AppError } from "../errors/app-error.js";

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof AppError) {
    res.status(error.statusCode).json({
      error: { code: error.code, message: error.message }
    });
    return;
  }

  console.error("Error no controlado en la API:", {
    name: error instanceof Error ? error.name : "UnknownError",
    message: error instanceof Error ? error.message : String(error)
  });
  res.status(500).json({
    error: { code: "INTERNAL_SERVER_ERROR", message: "Ocurrió un error interno. Intenta nuevamente." }
  });
};
