import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const htmlPath = path.join(rootDir, "docs", "MANUAL_NOC.html");
const pdfPath  = path.join(rootDir, "docs", "MANUAL_NOC.pdf");

const browserCandidates = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];

const browserPath = browserCandidates.find((c) => existsSync(c));
if (!browserPath) {
  console.error("No se encontró Microsoft Edge ni Google Chrome.");
  process.exit(1);
}
if (!existsSync(htmlPath)) {
  console.error(`No se encontró el manual HTML en: ${htmlPath}`);
  process.exit(1);
}

const fileUrl = "file:///" + htmlPath.replace(/\\/g, "/");
console.log("Generando PDF con:", browserPath);
console.log("Fuente:", fileUrl);
console.log("Destino:", pdfPath);

const proc = spawn(
  browserPath,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-extensions",
    "--disable-dev-shm-usage",
    "--no-pdf-header-footer",
    "--run-all-compositor-stages-before-draw",
    "--virtual-time-budget=5000",
    `--print-to-pdf=${pdfPath}`,
    fileUrl,
  ],
  { stdio: "inherit" }
);

// Timeout de 60 segundos
const timer = setTimeout(() => {
  console.log("Timeout de 60s alcanzado — verificando si el PDF fue creado...");
  proc.kill("SIGTERM");
  checkResult(0);
}, 60_000);

function checkResult(code) {
  clearTimeout(timer);
  if (existsSync(pdfPath)) {
    const stats = statSync(pdfPath);
    console.log(`\n✅ Manual PDF generado: ${pdfPath} (${(stats.size / 1024).toFixed(1)} KB)`);
    process.exit(0);
  } else {
    console.error(`\n❌ Edge terminó (código ${code}) pero no se generó el PDF.`);
    process.exit(1);
  }
}

proc.on("close", checkResult);

proc.on("error", (err) => {
  clearTimeout(timer);
  console.error("Error al lanzar el navegador:", err.message);
  process.exit(1);
});
