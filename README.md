# NOC Multi-Organización

Aplicación de operaciones para Genesys Cloud con API Node.js/Express y panel Vue 3 conectada en tiempo real a las APIs de Genesys Cloud mediante credenciales OAuth por organización.

## Estructura

```text
NOC/
├── backend/
│   └── src/
│       ├── config/          # Variables de entorno
│       ├── controllers/     # Adaptadores HTTP
│       ├── errors/          # Errores HTTP controlados
│       ├── middleware/      # Seguridad, rate limit, auth y errores
│       ├── routes/          # Rutas /api
│       ├── services/        # Clientes Genesys Cloud, caché y monitoreo
│       └── types/           # Contratos tipados
├── data/
│   ├── organizaciones.example.json
│   └── organizaciones.example.csv
├── frontend/
│   └── src/
│       ├── api.ts
│       ├── components/
│       ├── composables/
│       └── types.ts
├── .env.example
└── package.json
```

## Requisitos

- Node.js 20 o posterior (probado con Node 22)
- npm 10 o posterior

## Puesta en marcha en Windows

1. Abre PowerShell en `C:\Proyectos\NOC`.
2. El archivo de ejemplo ya está disponible como `C:\Proyectos\organizaciones.json`. Si clonas el proyecto en otro equipo o falta ese archivo, crea el archivo de datos desde el ejemplo:

   ```powershell
   if (-not (Test-Path C:\Proyectos\organizaciones.json)) {
     Copy-Item .\data\organizaciones.example.json C:\Proyectos\organizaciones.json
   }
   ```

   Para CSV, copia `.\data\organizaciones.example.csv` como `C:\Proyectos\organizaciones.csv`. Si existen ambos, se usa JSON primero. El JSON admite un arreglo raíz o `{ "organizaciones": [...] }`.
3. Configura el backend (opcional si los valores por defecto te sirven):

   ```powershell
   Copy-Item .\.env.example .\.env
   ```

   Ajusta `ORGANIZATIONS_DIR` o `ORGANIZATIONS_FILE` en `.env` si guardas el archivo en otra ruta. `ORGANIZATIONS_FILE` acepta un archivo `.json` o `.csv` específico. `CORS_ORIGINS` es una lista separada por comas.
4. Instala dependencias desde la raíz:

   ```powershell
   npm install
   ```
5. Inicia ambos servicios:

   ```powershell
   npm run dev
   ```

   - Frontend: <http://localhost:5173>
   - API: <http://127.0.0.1:3000/api/health>

   También se pueden iniciar por separado con `npm run dev:backend` y `npm run dev:frontend`.
6. En el navegador selecciona una organización. Busca por nombre, filtra por región, cambia las pestañas, usa **Actualizar ahora**, pausa/reanuda el sondeo o selecciona el intervalo de 15, 30 o 60 segundos. La acción **Revisar** solo marca una alerta en la sesión actual del navegador.

Para compilar ambos proyectos: `npm run build`.

## Archivo de organizaciones

Campos requeridos: `id`, `nombre`, `region` y `ambiente` o `entorno`. `id` debe ser único. `estadoBase` y `notas` son opcionales. También se aceptan campos de credenciales para facilitar una futura integración (`clientId`, `clientSecret`, `credentialRef`, `credencialRef`, `clientSecretEnv`), pero **la API nunca devuelve esos valores**. Se recomienda no guardar secretos en el archivo: usa un nombre de variable con `clientSecretEnv` y almacena el secreto solo en el entorno seguro del backend. La respuesta pública solo incluye `credentialConfigured`.

Ejemplo de referencia:

```json
[
  {
    "id": "acme-us-prod",
    "nombre": "Acme Contact Center",
    "region": "us-east-1",
    "ambiente": "Producción",
    "estadoBase": "Operativo",
    "notas": "Operación principal"
  }
]
```

El lector valida el contenido en cada consulta, detecta registros inválidos e identificadores duplicados y responde con un error JSON controlado. Archivo ausente: HTTP 404. Archivo vacío o inválido: HTTP 400. Error de lectura inesperado: HTTP 500. No se entrega un listado parcial si hay filas inválidas.

## API

- `GET /api/health` — salud del backend (exenta de autenticación).
- `GET /api/organizaciones` — listado sin secretos (`?search=` y `?region=` opcionales).
- `GET /api/wallboard` — resumen consolidado de todas las organizaciones (`?force=1` para saltar caché).
- `GET /api/organizaciones/:id/monitoreo` — métricas en tiempo real de Genesys Cloud (SLA/colas, agentes, SIP/Edges, calidad de voz, integraciones, rate limits, cambios recientes y alertas).
- `GET /api/trunks/srtp-ciphers?organizationId=...` — detalle de cipher suites SRTP por troncal.
- `GET /api/certificates?organizationId=...` — autoridades certificadoras y vencimientos.
- `GET /api/data-actions?organizationId=...` — estado, latencia y errores de Data Actions.
- `GET /api/organizaciones/:id/runbooks` — runbooks y contactos de escalamiento.
- `GET /api/organizaciones/:id/diagnostico?conversationId=...` — diagnóstico detallado por interacción.

## Informe 1: análisis de intenciones

En **Flujos**, selecciona y analiza el flujo de Architect, y luego carga el export de conversaciones en formato CSV o Excel. El archivo se procesa en el navegador y no se envía al backend. Debe incluir las columnas `Conversation ID`, `Session ID` y `Utterance` (también se acepta `Utterante`). Si incluye `Intent` e `Intent Confidence`, esos valores se muestran y se validan frente al catálogo del flujo.

La coincidencia de utterance se compara de forma exacta, ignorando mayúsculas, acentos y puntuación; si no existe un intent en el export, solo se sugiere uno cuando hay una coincidencia exacta y única con una frase del flujo. El paso a asesor se identifica mediante señales en `Ask Action`, `Flow Invocations`, `Tool Call` o `Data Action`; las señales de fallo se separan de los pasos detectados. El PDF y Excel **Informe 1: Intenciones** incluyen el resumen y el detalle cargado.

Errores devuelven `{ "error": { "code": "...", "message": "..." } }`. La API permite por defecto los orígenes locales `http://localhost:5173` y `http://127.0.0.1:5173` (configurable via `CORS_ORIGINS`).

## Seguridad y operación

- **Autenticación API (`NOC_API_TOKEN`)**: opcional en loopback (`127.0.0.1` / `localhost`) y obligatoria si el servidor escucha en otra interfaz. Acepta `Authorization: Bearer <token>` o `X-API-Key: <token>`.
- **Privacidad (`MASK_PII`)**: cuando es `true`, enmascara ANI/DNIS en el diagnóstico de conversaciones.
- **Rate limiting (`RATE_LIMIT_MAX_PER_MINUTE`)**: protege `/api` contra ráfagas excesivas por IP.
- **Credenciales**: centralizadas exclusivamente en el backend mediante `clientSecretEnv` o archivos locales; nunca se envían `clientSecret` al frontend.
