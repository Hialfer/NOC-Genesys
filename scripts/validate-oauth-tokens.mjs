/**
 * validate-oauth-tokens.mjs
 * Valida los datos reales de clientes OAuth para TODAS las orgs.
 * Verifica si la API de Genesys expone algún campo de fecha de emisión del token
 * que permita calcular días restantes hasta expiración.
 *
 * Uso: node scripts/validate-oauth-tokens.mjs
 */

import { readFileSync, readdirSync } from "fs";
import { resolve } from "path";

const ORG_DIR = "C:\\Proyectos\\organizaciones";

function loadOrgs() {
  return readdirSync(ORG_DIR)
    .filter((f) => f.endsWith(".txt"))
    .map((f) => {
      const content = readFileSync(resolve(ORG_DIR, f), "utf-8");
      const get = (key) => {
        const m = content.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, "mi"));
        return m ? m[1].trim() : null;
      };
      return {
        name: get("nombre") || f.replace(".txt", ""),
        clientId: get("clientId"),
        clientSecret: get("clientSecret"),
        region: get("region") || "mypurecloud.com",
      };
    })
    .filter((o) => o.clientId && o.clientSecret);
}

async function getToken(clientId, clientSecret, region) {
  const base64 = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch(`https://login.${region}/oauth/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${base64}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`OAuth ${res.status}`);
  return (await res.json()).access_token;
}

async function fetchOAuthClients(token, region) {
  const res = await fetch(`https://api.${region}/api/v2/oauth/clients?pageSize=100`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    if (res.status === 403) return { forbidden: true, entities: [] };
    throw new Error(`OAuth clients ${res.status}`);
  }
  const data = await res.json();
  return { forbidden: false, entities: data.entities ?? [] };
}

// ── Main ─────────────────────────────────────────────────────────────────────
const NOW = Date.now();
const orgs = loadOrgs();
console.log(`\n=== Validación OAuth Clients — ${orgs.length} orgs ===\n`);

// Detectar si la API expone campos de fecha de emisión de token
const knownFields = new Set();

for (const org of orgs) {
  console.log(`\n▶ ${org.name}  [${org.region}]`);
  try {
    const token = await getToken(org.clientId, org.clientSecret, org.region);
    const { forbidden, entities } = await fetchOAuthClients(token, org.region);

    if (forbidden) {
      console.log("   ⚠️  403 — sin acceso a /api/v2/oauth/clients");
      continue;
    }
    if (!entities.length) {
      console.log("   ℹ️  Sin clientes OAuth.");
      continue;
    }

    // Registrar todos los campos que tiene el primer cliente
    if (entities[0]) {
      Object.keys(entities[0]).forEach((k) => knownFields.add(k));
    }

    console.log(`   ${entities.length} clientes OAuth:`);
    for (const c of entities) {
      const validity = typeof c.accessTokenValiditySeconds === "number" ? c.accessTokenValiditySeconds : null;
      const validityDays = validity ? Math.round(validity / 86400) : null;

      // Buscar cualquier campo de fecha relacionado con tokens
      const dateFields = Object.entries(c)
        .filter(([k, v]) => typeof v === "string" && /date|time|created|issued|expir/i.test(k))
        .map(([k, v]) => `${k}=${v}`);

      const longToken = validity !== null && validity > 86400;
      const marker = longToken ? "🟡 LARGO" : "✅";

      console.log(
        `   ${marker} ${(c.name ?? "?").padEnd(45)} ` +
        `validity=${validityDays !== null ? validityDays + "d" : "—".padEnd(6)} ` +
        `state=${c.state ?? "?"}`
      );
      if (dateFields.length) {
        for (const df of dateFields) console.log(`         📅 ${df}`);
      }

      // Mostrar todos los campos del objeto para detectar campos ocultos
      const extraFields = Object.entries(c)
        .filter(([k]) => !["id","name","description","state","authorizedGrantType",
          "accessTokenValiditySeconds","allowedIPAddresses","registeredRedirectUri",
          "roleIds","roleDivisions","dateModified","selfUri"].includes(k))
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
      if (extraFields.length) {
        console.log(`         🔍 Campos extra: ${extraFields.slice(0, 5).join(" | ")}`);
      }
    }

  } catch (err) {
    console.log(`   ❌  ERROR: ${err.message}`);
  }
}

console.log("\n" + "─".repeat(80));
console.log("\n📋 Todos los campos disponibles en la API de OAuth clients:");
console.log("   " + [...knownFields].sort().join(", "));
console.log("\n⚠️  Nota: Si 'dateCreated' o 'tokenIssuedAt' NO aparece, la API de Genesys");
console.log("   NO expone la fecha de emisión del token activo, por lo que los 'días restantes'");
console.log("   NO se pueden calcular con precisión desde el backend.\n");
