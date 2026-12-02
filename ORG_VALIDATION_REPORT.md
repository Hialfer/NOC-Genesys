# Reporte de validación — Organizaciones NOC

**Fecha:** 2026-12-01
**Origen del catálogo:** `C:\Proyectos\organizaciones`

## Resumen

| Comprobación | Resultado |
|---|---:|
| Archivos de organización | **7** |
| Organizaciones cargadas por la API local | **7/7** |
| IDs duplicados | **0** |
| Regiones válidas | **7/7** |
| Autenticación OAuth directa contra Genesys Cloud | **7/7 exitosa** |
| Credenciales reconocidas por el backend | **7/7** |
| Endpoint de monitoreo del NOC | **7/7 HTTP 200** |

Un HTTP 200 del NOC solo confirma disponibilidad de esa ruta; no significa que todas las métricas tengan datos o permisos.

## Catálogo actual

| ID local | Archivo | Nombre | Región | Ambiente | OAuth | Credencial reconocida |
|---|---|---|---|---|---|---|
| `bancaribe` | `Bancaribe.txt` | Bancaribe | `usw2.pure.cloud` | Producción | OK | Sí |
| `lilly-latam` | `lilly-latam.txt` | Lilly-latam | `mypurecloud.com` | Producción | OK | Sí |
| `steren` | `steren.txt` | steren | `usw2.pure.cloud` | Producción | OK | Sí |
| `tecniscan` | `tecniscan.txt` | tecniscan | `mxc1.pure.cloud` | Producción | OK | Sí |
| `uala-arg` | `uala-arg.txt` | Uala-Arg | `mypurecloud.com` | Producción | OK | Sí |
| `vardi-seguros` | `vardiseguros.txt` | vardi_seguros | `mypurecloud.com` | Producción | OK | Sí |
| `wuzi` | `wuzi.txt` | Wuzi | `usw2.pure.cloud` | Producción | OK | Sí |

## Disponibilidad por organización

Los siguientes estados provienen de consultas actuales al wallboard del NOC. “Disponible” indica que la fuente respondió; no garantiza que contuviera registros para cada indicador.

| Organización | Estado NOC | Analytics | Colas | Llamadas | Presencia | Calidad de voz | Trunks/Edges | Auditoría |
|---|---|---|---|---|---|---|---|---|
| Bancaribe | Degradado | Disponible | Disponible | Sin datos | Disponible | Disponible | Disponible | No disponible |
| Lilly-latam | Operativo | Disponible | Disponible | Disponible | Disponible | Disponible | Disponible | No disponible |
| steren | Degradado | Disponible | Disponible | Disponible | Disponible | Sin datos | Disponible | No disponible |
| tecniscan | Degradado | Disponible | Sin datos | Sin datos | Disponible | Sin datos | Sin datos | No disponible |
| Uala-Arg | Degradado | Disponible | Sin datos | Sin datos | Disponible | Sin datos | Sin datos | No disponible |
| vardi-seguros | Operativo | Disponible | Disponible | Disponible | Disponible | Disponible | Disponible | No disponible |
| Wuzi | Degradado | Sin datos | Sin datos | Sin datos | Disponible | Sin datos | Sin datos | No disponible |

La auditoría se reportó no disponible en las siete organizaciones. Las consultas de auditoría indicaron errores de autorización/HTTP 403 en tecniscan, Uala-Arg y Wuzi; para Bancaribe, Lilly-latam, steren y vardi-seguros indicaron timeout. La ruta local devolvió HTTP 200, pero `recentChangesAvailable` fue falso y se generó una alerta; no debe interpretarse como “sin cambios”.

### Campos sin valor: causa comprobada

| Organización | Campos/fuentes sin dato | Evidencia actual |
|---|---|---|
| Bancaribe | Llamadas activas | La consulta de detalles devolvió una muestra parcial de **500/1.709** interacciones. El conteo completo se marca no disponible en lugar de presentarse como total. Auditoría: timeout. |
| Lilly-latam | Auditoría | Las fuentes principales respondieron; la consulta de auditoría agotó el tiempo de espera. |
| steren | SLA, ASA y AHT; calidad de voz | Analytics y observaciones de colas respondieron, pero el denominador de SLA fue **0** y no había colas críticas; ASA/AHT no tienen muestra para calcularse. Calidad de voz no tuvo muestras. Auditoría: timeout. |
| tecniscan | Observaciones de colas, detalles de llamadas, voz, trunks/Edges y auditoría | Analytics general y presencia disponibles; las fuentes señaladas devolvieron errores de acceso/permisos. SLA disponible: **522/1.922**. |
| Uala-Arg | SLA, ASA/AHT, observaciones de colas, detalles de llamadas, voz, trunks/Edges y auditoría | Analytics general y presencia disponibles, pero el denominador de SLA fue **0**; las consultas de colas, llamadas, telefonía y auditoría dieron errores de acceso/permisos. |
| vardi-seguros | Auditoría | Las fuentes principales respondieron; la consulta de auditoría agotó el tiempo de espera. |
| Wuzi | Analytics, colas, llamadas, voz, trunks/Edges y auditoría | Solo presencia estuvo disponible. Analytics y las demás fuentes no respondieron con datos utilizables; los ceros internos de SLA **no son métricas** cuando Analytics está no disponible. |

En steren y Uala-Arg, SLA **0/0** significa que no existe denominador para el periodo consultado; SLA/ASA/AHT quedan como “Sin datos”, no como 0%. En Wuzi, la disponibilidad de Analytics es falsa, por lo que tampoco se deben interpretar sus contadores en cero como ausencia real de actividad. Las respuestas HTTP 200 del wallboard y de las rutas por organización no cambian estos estados de fuente.

## Permisos OAuth verificados

En Genesys Cloud Client Credentials no se valida una lista OAuth `scope` como la de un flujo web; el acceso efectivo se determina por los roles y permisos asignados al OAuth client.

| Organización | OAuth client configurado localizado sin revelar su ID | Lectura del rol/permisos | Cobertura de divisiones | Resultado |
|---|---|---|---|---|
| Bancaribe | Sí | HTTP 200; permisos requeridos presentes | Todas | Verificado |
| Lilly-latam | Sí | HTTP 200; permisos requeridos presentes | Todas | Verificado |
| steren | Sí | HTTP 200; permisos requeridos presentes | Todas | Verificado |
| vardi-seguros | Sí | HTTP 200; permisos requeridos presentes | Todas | Verificado |
| tecniscan | No verificable | Inventario `/api/v2/oauth/clients` devolvió HTTP 403 | No verificable | No se pudo leer el rol; endpoints funcionales presentan 403 |
| Uala-Arg | No verificable | Inventario `/api/v2/oauth/clients` devolvió HTTP 403 | No verificable | No se pudo leer el rol; endpoints funcionales presentan 403 |
| Wuzi | No verificable | Inventario `/api/v2/oauth/clients` devolvió HTTP 403 | No verificable | No se pudo leer el rol; endpoints funcionales presentan 403 |

Para los cuatro clientes que se pudieron contrastar contra la configuración local, los roles incluyen permisos de Analytics de conversaciones, observaciones de colas, detalles y Flow Aggregates; lectura de usuarios, colas, auditoría, acciones de integración, clientes OAuth y roles de autorización. También contienen `telephony:plugin:all`, un permiso amplio que conviene revisar bajo mínimo privilegio; no se modificó.

La autenticación funciona y el token permite consultas en las siete organizaciones, pero eso **no** significa que cada token tenga todos los permisos. En tecniscan, Uala-Arg y Wuzi hay permisos insuficientes para varias fuentes. Sin poder leer su inventario de roles, no se puede atribuir cada 403 a un permiso individual con certeza. Se requiere que un administrador de Genesys revise los roles asignados a esos tres OAuth clients y habilite los permisos estrictamente necesarios para los endpoints rechazados.

## Endpoints secundarios

| Fuente | Resultado |
|---|---|
| Data Actions / métricas de ejecución | Respondió para Bancaribe, Lilly-latam, steren y vardi-seguros; HTTP 403 para tecniscan, Uala-Arg y Wuzi |
| Autoridades de certificados | Respondió para Bancaribe, Lilly-latam, steren y vardi-seguros; HTTP 403 para tecniscan, Uala-Arg y Wuzi |
| Flow Containment | Bancaribe: HTTP 200, datos presentes, 7 flows y 17.577 entradas; modo mixto, contención neta 27,4% y salida por fallo 53% |

Los HTTP 403 se dejan como “sin permisos/HTTP 403”; no se atribuyen a scopes específicos sin confirmar la causa con el administrador de Genesys.

## Validación de telefonía y red

Consulta reciente de monitoreo por organización. Las cifras de MOS, latencia y pérdida proceden de muestras de conversaciones de Genesys; no son pruebas sintéticas de la red.

| Organización | Conversaciones de voz consultadas | Llamadas activas | Calidad de voz | Trunks / SRTP configurado | Edges |
|---|---:|---|---|---|---|
| Bancaribe | 500 de 1.635; muestra truncada | No se publica el conteo parcial | MOS 4,81; latencia 33 ms; pérdida 0% | 3 / cipher presente en 3 | 2, ambos reportados Operativos |
| Lilly-latam | 101 de 101 | 1 entrante, 0 salientes | MOS 4,78; latencia 36 ms; pérdida 0,09% | 2 / cipher presente en 1 | 2, ambos reportados Operativos |
| steren | 1 de 1 | 0 entrantes, 0 salientes | Sin muestras de calidad | 9 / cipher presente en 9 | 8, todos reportados Operativos |
| tecniscan | Sin acceso a detalles | Sin acceso | Sin datos | Sin acceso | Sin acceso |
| Uala-Arg | Sin acceso a detalles | Sin acceso | Sin datos | Sin acceso | Sin acceso |
| vardi-seguros | 72 de 72 | 0 entrantes, 3 salientes | MOS 4,75; latencia 50 ms; pérdida 0,26% | 1 / cipher presente en 1 | 3, todos reportados Operativos |
| Wuzi | Sin acceso a Analytics/detalles | Sin acceso | Sin datos | Sin acceso | Sin acceso |

En las cuatro organizaciones con configuración de trunks visible, la lista de trunks por Edge no devolvió instancias y el servicio usó `trunkbasesettings`. Por eso hay datos de configuración (servidores SIP/ciphers), pero no valores de llamadas por trunk, QoS, canales ni conectividad actual (`connected` queda desconocido). Los estados “Operativo” de esos trunks reflejan configuración habilitada/en servicio, **no una conexión SIP en vivo verificada**. No usar esos estados como prueba de salud de red.

`jitterMs` no se obtiene de Genesys en el código actual y se entrega siempre como nulo; no está validado para ninguna organización. En las tres organizaciones sin permisos telephony, los datos de trunks y Edges no están disponibles. La muestra truncada de Bancaribe explica los “Sin datos” de llamadas entrantes/salientes activas: se rechaza publicar un conteo parcial como si fuera total.

## Fuentes Genesys y tratamiento

| Grupo de datos | Fuente Genesys Cloud observada | Tratamiento |
|---|---|---|
| Presencia y estado de enrutamiento | `GET /api/v2/users` con expansión de presencia y routing status | Se cuentan usuarios con estados reconocidos; sin respuesta no se devuelve cero |
| Analytics de conversaciones | `POST /api/v2/analytics/conversations/aggregates/query` | Agregados de conversaciones por dimensiones; disponibilidad se informa aparte de los valores |
| Colas y observaciones | `GET /api/v2/routing/queues` y `POST /api/v2/analytics/queues/observations/query` | Métricas actuales por cola; falta de observaciones no se presenta como cero disponible |
| Llamadas / detalles de conversación | `POST /api/v2/analytics/conversations/details/query` | Registros y duración se usan solo si Genesys devuelve datos |
| Edges y sitios | `GET /api/v2/telephony/providers/edges` y `/api/v2/telephony/providers/edges/sites` | Estado se deriva de la respuesta de Genesys; fallos degradan la disponibilidad |
| Trunks | Rutas de Genesys bajo `/api/v2/telephony/providers/edges/trunks` y `trunkbasesettings` | Saturación/estado depende de métricas reales; errores no se convierten en “Operativo” |
| Calidad de voz | Datos de calidad asociados a conversaciones de Genesys | Solo se marca disponible cuando existen muestras reales |
| Auditoría | `POST /api/v2/audits/query` y consulta del job | Error, falta de datos y auditoría disponible quedan diferenciados |
| Data Actions | `/api/v2/integrations/actions` y agregados `/api/v2/analytics/actions/aggregates/query` | El 403 se mantiene visible como fuente no disponible |
| Certificados | `GET /api/v2/telephony/providers/edges/certificateauthorities` | Se reporta la disponibilidad del endpoint por separado |
| Flow Containment | `/api/v2/analytics/flows/aggregates/query`, lista de `/api/v2/flows` y detalles de conversaciones cuando se requiere fallback | Se marca modo exacto/mixto/aproximado; no se calcula porcentaje si no hay denominador |

Los nombres de las rutas describen la fuente implementada; la disponibilidad observada varía por organización y por permisos. Un endpoint HTTP 200 sin registros no valida la existencia de la métrica.

## Correcciones verificadas en esta revisión

- Los porcentajes de éxito de la telemetría cuentan únicamente respuestas HTTP 2xx.
- La calidad de voz requiere muestras reales para marcarse disponible.
- La falta de datos de trunks/Edges degrada el estado, en vez de comunicar “Operativo”.
- Auditoría no disponible se expone como estado/error y no como “sin cambios”.
- El cálculo global mixto de Flow Containment pondera los resultados por entradas y no muestra porcentajes sin denominador.
- Resumen frontend: la ausencia de presencia u observaciones de colas ya no se sustituye por ceros.

## Pruebas y compilación

- `npm run build`: backend y frontend compilan correctamente.
- `npx tsx --test backend/test/data-integrity.test.ts`: **3 pruebas pasaron**.
- `git diff --check`: pasó; Git mostró avisos de normalización LF/CRLF en archivos existentes.
- Validación en vivo: catálogo de **7/7**, wallboard y rutas de monitoreo **7/7 HTTP 200**; sin errores 429/5xx en la telemetría de las tarjetas. Flow Containment de Bancaribe HTTP 200 con datos. Auditoría no disponible en 7/7 (3 errores de acceso y 4 timeouts).
- Verificación en navegador: la interfaz cargó y redirigió a autenticación; `/api/status` respondió HTTP 401. No se validaron visualmente el dashboard ni el cambio de organización porque no se proporcionó una sesión autenticada.

## Seguridad y alcance

Las pruebas en Genesys se limitaron a autenticación y operaciones de lectura. No se modificaron permisos, configuraciones, recursos ni datos de Genesys. No se incluyen valores de secretos, tokens ni client IDs. Los archivos de organización contienen credenciales; manténgalas fuera de reportes y del control de versiones, y use almacenamiento protegido.
