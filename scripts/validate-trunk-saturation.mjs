/**
 * validate-trunk-saturation.mjs
 * Valida la lógica de alertas de saturación de troncales para TODAS las organizaciones.
 *
 * Uso: node scripts/validate-trunk-saturation.mjs
 */

import { fileURLToPath } from "url";
import { dirname, resolve } from "path";
import { readFileSync, readdirSync } from "fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ORG_DIR = "C:\\Proyectos\\organizaciones";

// ── Leer todas las orgs desde *.txt ──────────────────────────────────────────
function loadOrgs() {
  const files = readdirSync(ORG_DIR).filter((f) => f.endsWith(".txt"));
  return files.map((f) => {
    const content = readFileSync(resolve(ORG_DIR, f), "utf-8");
    const get = (key) => {
      const m = content.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, "mi"));
      return m ? m[1].trim() : null;
    };
    return {
      file: f,
      name: get("nombre") || get("name") || f.replace(".txt", ""),
      clientId: get("clientId"),
      clientSecret: get("clientSecret"),
      region: get("region") || "mypurecloud.com",
    };
  }).filter((o) => o.clientId && o.clientSecret);
}

// ── OAuth client_credentials ──────────────────────────────────────────────────
async function getToken(clientId, clientSecret, region) {
  const base64 = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch(`https://login.${region}/oauth/token`, {
    method: "POST",
    headers: { "Authorization": `Basic ${base64}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`OAuth ${res.status}`);
  const data = await res.json();
  return data.access_token;
}

// ── Obtener troncales externas con métricas ───────────────────────────────────
async function getExternalTrunks(token, region) {
  const listRes = await fetch(
    `https://api.${region}/api/v2/telephony/providers/edges/trunks?pageSize=100&trunkType=EXTERNAL`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!listRes.ok) {
    if (listRes.status === 403) return { forbidden: true, trunks: [] };
    throw new Error(`Trunks ${listRes.status}`);
  }
  const listData = await listRes.json();
  const entities = listData.entities || [];

  const results = [];
  for (const trunk of entities) {
    if (!trunk.id) continue;
    let inbound = null, outbound = null;
    try {
      const mRes = await fetch(
        `https://api.${region}/api/v2/telephony/providers/edges/trunks/${trunk.id}/metrics`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (mRes.ok) {
        const m = await mRes.json();
        inbound  = m.calls?.inbound  ?? null;
        outbound = m.calls?.outbound ?? null;
      }
    } catch { /* ignore */ }

    const max = trunk.maxConcurrentCalls ?? null;
    const concurrent = inbound !== null && outbound !== null ? inbound + outbound : null;
    const satPct = concurrent !== null && max && max > 0
      ? Math.min(100, Math.round((concurrent / max) * 100))
      : null;

    results.push({
      name: trunk.name,
      inbound,
      outbound,
      concurrent,
      max,
      satPct,
      enabled: trunk.enabled ?? null,
      inService: trunk.inService ?? null,
    });
  }
  return { forbidden: false, trunks: results };
}

// ── Lógica de alertas (igual que monitoring-service.ts) ───────────────────────
function computeAlerts(trunks) {
  const sat = trunks.filter((t) => t.satPct !== null && t.satPct >= 90);
  const t100 = sat.filter((t) => t.satPct >= 100);
  const t95  = sat.filter((t) => t.satPct >= 95 && t.satPct < 100);
  const t90  = sat.filter((t) => t.satPct >= 90 && t.satPct < 95);
  const alerts = [];
  if (t100.length) alerts.push({ level: "🔴 CRÍTICA 100%", items: t100 });
  if (t95.length)  alerts.push({ level: "🔴 CRÍTICA ≥95%",  items: t95  });
  if (t90.length)  alerts.push({ level: "🟡 ADVERTENCIA ≥90%", items: t90 });
  return alerts;
}

// ── Barra visual ─────────────────────────────────────────────────────────────
function bar(concurrent, max, satPct) {
  if (max === null) return `[sin límite] ${concurrent ?? "?"} activas`;
  const filled = Math.round((satPct ?? 0) / 10);
  return `[${"█".repeat(filled)}${"░".repeat(10 - filled)}] ${concurrent ?? "?"}/${max}ch (${satPct ?? "?"}%)`;
}

// ── Main ──────────────────────────────────────────────────────────────────────
const pad = (s, n) => String(s ?? "—").padEnd(n).slice(0, n);

console.log("\n=== Validación de Saturación de Troncales — Todas las Orgs ===\n");

const orgs = loadOrgs();
console.log(`Orgs encontradas: ${orgs.length}\n`);
console.log("─".repeat(110));

let orgsConAlerta = 0;
let orgsOk = 0;
let orgsForbidden = 0;

for (const org of orgs) {
  console.log(`\n▶ ${org.name}  [${org.region}]`);
  try {
    const token = await getToken(org.clientId, org.clientSecret, org.region);
    const { forbidden, trunks } = await getExternalTrunks(token, org.region);

    if (forbidden) {
      console.log("   ⚠️  Sin permisos OAuth para consultar troncales (403).");
      orgsForbidden++;
      continue;
    }
    if (!trunks.length) {
      console.log("   ℹ️  Sin troncales EXTERNAL.");
      orgsOk++;
      continue;
    }

    const alerts = computeAlerts(trunks);
    if (alerts.length) {
      orgsConAlerta++;
      for (const a of alerts) {
        console.log(`   ${a.level}`);
        for (const t of a.items) {
          console.log(`      • ${t.name.padEnd(40)} ${bar(t.concurrent, t.max, t.satPct)}`);
        }
      }
    } else {
      console.log("   ✅  Sin alertas de saturación (< 90%)");
      orgsOk++;
    }

    // Tabla detallada de todas las troncales
    for (const t of trunks) {
      const satTag = t.satPct === null ? "sin límite" :
                     t.satPct >= 100 ? "🔴 100% SAT" :
                     t.satPct >= 95  ? "🔴 ≥95% CRIT" :
                     t.satPct >= 90  ? "🟡 ≥90% WARN" :
                     t.satPct >= 80  ? "🟠 ≥80%" :
                                       "🟢 OK";
      console.log(
        `   ${pad(t.name, 42)} ${bar(t.concurrent, t.max, t.satPct).padEnd(32)} ${satTag}`
      );
    }

  } catch (err) {
    console.log(`   ❌  ERROR: ${err.message}`);
  }
}

console.log("\n" + "─".repeat(110));
console.log(`\n📊 RESUMEN:`);
console.log(`   • Orgs validadas    : ${orgs.length}`);
console.log(`   • Sin alertas (OK)  : ${orgsOk}`);
console.log(`   • Con alerta ≥90%   : ${orgsConAlerta}`);
console.log(`   • Sin permiso (403) : ${orgsForbidden}`);
console.log();
