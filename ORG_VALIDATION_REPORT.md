# Reporte de Auditoría — Organizaciones NOC
**Fecha:** 2026-11-27 · **Rama:** develop · **Auditor:** Revisión automatizada + verificación contra Genesys Cloud

---

## Resumen ejecutivo

| Métrica | Resultado |
|---|---|
| Total de organizaciones | **14** |
| IDs duplicados | ✅ Ninguno |
| Nombres duplicados | ✅ Ninguno |
| Regiones válidas (regex Genesys) | ✅ 14/14 |
| Credenciales configuradas | ✅ 14/14 |
| Autenticación OAuth exitosa en Genesys | ✅ 14/14 |
| Build backend TypeScript | ✅ Sin errores |
| Build frontend Vue + TypeScript | ✅ Sin errores |

---

## Resultado por organización (verificado contra Genesys Cloud)

| ID local | Nombre local | Nombre Genesys | Región | Ambiente | OAuth | Monitoreo | Trunks | Edges | Certificados | Data Actions |
|---|---|---|---|---|---|---|---|---|---|---|
| `alfred-app` | Alfred App | Alfred App | `mypurecloud.com` | Producción | ✅ | Operativo (2 alertas) | — | — | ⚠️ 403 | ✅ 36 acciones |
| `bancaribe` | Bancaribe | Bancaribe | `usw2.pure.cloud` | Producción | ✅ | Operativo (3 alertas) | 9 | 2 | ✅ 3 | ✅ 99 acciones |
| `banescopam` | banescopam | banescopam | `mypurecloud.com` | Producción | ✅ | Operativo (5 alertas) | 8 | 3 | ✅ 6 | ✅ 103 acciones |
| `corporacionbct` | corporacionbct | corporacionbct | `usw2.pure.cloud` | Producción | ✅ | Operativo (3 alertas) | 8 | 3 | ✅ 1 | ✅ 43 acciones |
| `fundacion-msi` | Fundacion MSI | Fundacion MSI | `mypurecloud.com` | Producción | ✅ | Operativo (5 alertas) | 10 | 2 | ✅ 1 | ✅ 128 acciones |
| `lcr` | LCR | LCR | `mypurecloud.com` | Producción | ✅ | Operativo (2 alertas) | — | — | ⚠️ 403 | ⚠️ 403 |
| `lilly-latam` | Lilly-latam | Lilly-latam | `mypurecloud.com` | Producción | ✅ | Operativo (2 alertas) | — | — | ⚠️ 403 | ⚠️ 403 |
| `steren` | steren | steren | `usw2.pure.cloud` | Producción | ✅ | Operativo (0 alertas) | 15 | 8 | ✅ 1 | ⚠️ 403 |
| `tecniscan` | tecniscan | Tecniscan | `mxc1.pure.cloud` | Producción | ✅ | Operativo (2 alertas) | — | — | ⚠️ 403 | ⚠️ 403 |
| `thundernet` | thundernet | thundernet | `mypurecloud.com` | Producción | ✅ | Operativo (5 alertas) | 12 | 2 | ✅ 1 | ✅ 94 acciones |
| `uala-arg` | Uala-Arg | Uala-Arg | `mypurecloud.com` | Producción | ✅ | Operativo (1 alerta) | — | — | ⚠️ 403 | ⚠️ 403 |
| `universalgroup` | universalgroup | universalgroup | `mypurecloud.com` | Producción | ✅ | Operativo (5 alertas) | 12 | 2 | ✅ 1 | ✅ 78 acciones |
| `vardi-seguros` | vardi_seguros | vardi_seguros | `mypurecloud.com` | Producción | ✅ | Operativo (2 alertas) | — | — | ⚠️ 403 | ⚠️ 403 |
| `wuzi` | Wuzi | Wuzi | `usw2.pure.cloud` | Producción | ✅ | Operativo (1 alerta) | — | — | ⚠️ 403 | ⚠️ 403 |

> ⚠️ 403 = Sin permisos OAuth para ese endpoint. No es error de datos; el NOC lo muestra como "Sin permisos" correctamente.

---

## Inconsistencias corregidas

### #1 — Nombre incorrecto: banescopan.txt
**Archivo:** C:\Proyectos\organizaciones\banescopan.txt
- **Antes:** `nombre=banescopan`
- **Después:** `nombre=banescopam`
- **Causa:** Typo con `n` en lugar de `m`. El nombre real en Genesys Cloud es `banescopam` (domain: banescopam, país: PA).
- **Impacto:** El ID generado cambia de `banescopan` → `banescopam`. Se actualizó también `C:\Proyectos\runbooks.json`.

### #2 — Campo huérfano en thundernet.txt
**Archivo:** C:\Proyectos\organizaciones\thundernet.txt
- **Antes:** `SocialHubAppId:` (usa `:` en lugar de `=` → nunca se parseaba)
- **Después:** `# SocialHubAppId=` (comentado correctamente)
- **Causa:** Separador incorrecto; el parser usa `=`.
- **Impacto:** El campo era ignorado silenciosamente. Ahora está documentado como comentario.

---

## Observaciones sin corrección requerida

| Org | Observación |
|---|---|
| `tecniscan` | Nombre local `tecniscan` (minúscula) vs Genesys `Tecniscan` — no es error, el ID es correcto. |
| `vardi-seguros` | Nombre `vardi_seguros` con underscore = correcto en Genesys. El ID `vardi-seguros` es generado por slugify. |
| `lcr` | Nombre local `LCR` es la abreviación de Liberty CR. Consistente en Genesys. |
| `banescopam` | El archivo se llama `banescopan.txt`. Se recomienda renombrarlo opcionalmente. |

---

## Estado del aplicativo

### Backend ✅
- TypeScript compila sin errores
- Todos los servicios están correctamente interconectados
- Validación Zod activa en `organization-service.ts`
- Rate limiter y security headers configurados
- Cache TTL: 5 s catálogo, 15 s wallboard

### Frontend ✅
- Vue 3 + TypeScript compila sin errores (2150 módulos)
- Bundle: 149.61 kB JS + 29.45 kB CSS
- Manejo de AbortController y errores en todas las peticiones

### Configuración ✅
- `.env` apunta correctamente a `C:\Proyectos\organizaciones`
- `runbooks.json` actualizado con ID `banescopam`

---

## Recomendaciones (no bloqueantes)

1. **Renombrar** `banescopan.txt` → `banescopam.txt` para consistencia visual.
2. **Agregar scope** de Certificados y Data Actions a los OAuth clients de: `alfred-app`, `lcr`, `lilly-latam`, `steren`, `tecniscan`, `uala-arg`, `vardi-seguros`, `wuzi`.
3. **Configurar runbooks** individuales para las 13 orgs que aún no tienen en `runbooks.json`.
4. **Agregar campo `ambiente`** explícito en los `.txt` si alguna org tiene entorno de pruebas.
