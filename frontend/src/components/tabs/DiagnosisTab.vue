<script setup lang="ts">
import { computed, ref } from "vue";
import { AlertTriangle, AudioLines, Check, Copy, Download, GitCommitHorizontal, ShieldAlert, ShieldCheck, Users } from "@lucide/vue";
import type { ConversationDiagnosis, PcapFinding, SipTraceMessage } from "../../types";
import { formatDateTimeMedium, formatTimeSeconds, formatWait } from "../../utils/formatters";
import MergedAudioPlayer, { type AudioSegment } from "../MergedAudioPlayer.vue";

const props = defineProps<{
  conversationId: string;
  diagnosis: ConversationDiagnosis | null;
  loading: boolean;
  error: string;
}>();

const emit = defineEmits<{
  "update:conversationId": [value: string];
  diagnose: [];
}>();

const sipMessages = computed(() => props.diagnosis?.sipTrace?.messages ?? []);

const sipEndpoints = computed(() => props.diagnosis?.sipTrace?.endpoints ?? null);

const externalEndpointIps = computed(() => {
  const captured = sipEndpoints.value?.externalIps ?? [];
  if (captured.length) return captured;
  const fromMessages = sipMessages.value
    .map((m) => (m.direction === "inbound_to_genesys" ? m.sourceIp : m.destinationIp))
    .filter((ip): ip is string => Boolean(ip));
  return [...new Set(fromMessages)];
});

const trunkFallbackIps = computed(() => {
  if (externalEndpointIps.value.length > 0) return [];
  return (sipEndpoints.value?.trunkConfiguredIps ?? []).slice(0, 4);
});

const genesysEndpointIps = computed(() => {
  const ips = sipEndpoints.value?.genesysIps ?? [];
  if (ips.length) return ips;
  const fromMessages = sipMessages.value
    .map((m) => (m.direction === "inbound_to_genesys" ? m.destinationIp : m.sourceIp))
    .filter((ip): ip is string => Boolean(ip && /^\d{1,3}(?:\.\d{1,3}){3}/.test(ip)));
  return [...new Set(fromMessages)];
});

const genesysEndpointDomains = computed(() => {
  const doms = sipEndpoints.value?.genesysDomains ?? [];
  if (doms.length) return doms;
  const fromRuri = sipMessages.value
    .map((msg) => msg.ruri?.split("@")[1])
    .filter((domain): domain is string => Boolean(domain && /pure\.cloud|mypurecloud|genesys/i.test(domain)));
  return [...new Set(fromRuri)];
});

const externalEndpointLabel = computed(() => {
  const firstExternal = sipMessages.value.find(
    (msg) => msg.direction === "inbound_to_genesys" && msg.userAgent
  );
  if (firstExternal?.userAgent) return firstExternal.userAgent;
  const firstFrom = sipMessages.value.find((msg) => msg.fromUser)?.fromUser;
  return firstFrom ? `Externo (${firstFrom})` : "Origen / SBC Externo";
});

const genesysEndpointLabel = computed(() => {
  const firstGenesys = sipMessages.value.find(
    (msg) => msg.direction === "outbound_from_genesys" && msg.userAgent
  );
  return firstGenesys?.userAgent ?? genesysEndpointDomains.value[0] ?? "Genesys Cloud SIP";
});

const sipCallIds = computed(() =>
  [...new Set(sipMessages.value.map((msg) => msg.callId).filter((id): id is string => Boolean(id)))]
);

const timelineModel = computed(() => {
  const diag = props.diagnosis;
  if (!diag) return null;

  let minMs = diag.conversationStart ? Date.parse(diag.conversationStart) : Number.POSITIVE_INFINITY;
  let maxMs = diag.conversationEnd ? Date.parse(diag.conversationEnd) : Number.NEGATIVE_INFINITY;

  for (const p of diag.participants) {
    for (const s of p.sessions) {
      for (const seg of s.segments) {
        if (seg.start) {
          const ms = Date.parse(seg.start);
          if (!Number.isNaN(ms)) minMs = Math.min(minMs, ms);
        }
        if (seg.end) {
          const ms = Date.parse(seg.end);
          if (!Number.isNaN(ms)) maxMs = Math.max(maxMs, ms);
        }
      }
    }
  }

  if (!Number.isFinite(minMs)) minMs = Date.now() - 60_000;
  if (!Number.isFinite(maxMs) || maxMs <= minMs) maxMs = minMs + 60_000;
  const spanMs = maxMs - minMs;

  const segmentColor = (segType: string): string => {
    const t = segType.toLowerCase();
    if (t === "interact") return "#15803d";
    if (t === "scheduled") return "#64748b";
    if (t === "dialing" || t === "alerting" || t === "contacting") return "#0284c7";
    if (t === "ivr" || t === "acd") return "#4f46e5";
    if (t === "wrapup") return "#d97706";
    return "#475569";
  };

  const lanes: Array<{
    key: string;
    participantName: string;
    participantType: string;
    mediaType: string;
    direction: string;
    bars: Array<{
      label: string;
      leftPct: number;
      widthPct: number;
      color: string;
      tooltip: string;
      showText: boolean;
    }>;
  }> = [];

  for (const p of diag.participants) {
    for (const s of p.sessions) {
      const bars = s.segments.map((seg) => {
        const sMs = seg.start ? Date.parse(seg.start) : minMs;
        const eMs = seg.end ? Date.parse(seg.end) : maxMs;
        const leftPct = Math.max(0, Math.min(99.5, ((sMs - minMs) / spanMs) * 100));
        const rawWidth = ((Math.max(eMs, sMs) - sMs) / spanMs) * 100;
        const widthPct = Math.max(0.7, Math.min(100 - leftPct, rawWidth));
        const qLabel = seg.queueName;
        const tooltip = [
          seg.segmentType,
          seg.start ? formatTimeSeconds(seg.start) : null,
          seg.end ? `→ ${formatTimeSeconds(seg.end)}` : null,
          qLabel ? `Cola: ${qLabel}` : null,
          seg.disconnectType ? `Desconexión: ${seg.disconnectType}` : null
        ]
          .filter(Boolean)
          .join(" · ");

        return {
          label: seg.segmentType,
          leftPct,
          widthPct,
          color: segmentColor(seg.segmentType),
          tooltip,
          showText: widthPct >= 7
        };
      });

      lanes.push({
        key: `${p.participantId ?? p.name}-${s.sessionId ?? s.mediaType ?? Math.random()}`,
        participantName: p.name,
        participantType: p.type,
        mediaType: s.mediaType ?? "voice",
        direction: s.direction ?? "",
        bars
      });
    }
  }

  const ticks = Array.from({ length: 6 }, (_, i) => {
    const ms = minMs + (spanMs * i) / 5;
    return {
      pct: (i / 5) * 100,
      label: formatTimeSeconds(new Date(ms).toISOString())
    };
  });

  return { lanes, ticks };
});

function sipToneClass(msg: SipTraceMessage): string {
  if (/^[456]\d{2}$/.test(msg.method)) return "sip-tone-error";
  if (msg.method === "200" || msg.method === "202") return "sip-tone-ok";
  if (msg.method === "BYE" || msg.method === "CANCEL") return "sip-tone-warn";
  if (msg.isResponse) return "sip-tone-info";
  return "sip-tone-req";
}

const recordingItems = computed(() => props.diagnosis?.recordings?.items ?? []);

const playableRecordingSegments = computed<AudioSegment[]>(() =>
  recordingItems.value
    .filter((item) => item.channels.length > 0)
    .map((item) => ({
      id: item.id,
      durationSeconds: item.durationSeconds,
      channels: item.channels
    }))
);

const primaryMediaInfo = computed(() => {
  const d = props.diagnosis;
  if (!d) return { raw: "unknown", label: "Sin datos", isVoice: true };
  const mediaTypes = new Set<string>();
  for (const p of d.participants) {
    for (const s of p.sessions ?? []) {
      if (s.mediaType) mediaTypes.add(s.mediaType.toLowerCase());
    }
  }
  const recMedia = d.recordings?.items?.[0]?.media?.toLowerCase();
  if (recMedia && mediaTypes.size === 0) mediaTypes.add(recMedia);

  const raw = Array.from(mediaTypes)[0] ?? "voice";
  const isVoice = raw === "voice" || raw === "audio" || raw === "callback";
  const labelMap: Record<string, string> = {
    voice: "Voz (voice)",
    audio: "Audio (audio)",
    message: "Mensajería (message / WhatsApp / SMS)",
    email: "Correo electrónico (email)",
    chat: "Webchat (chat)",
    callback: "Callback (callback)",
    screenshare: "Pantalla compartida (screenshare)"
  };
  return {
    raw,
    label: labelMap[raw] ?? raw,
    isVoice
  };
});

const consolidatedRecordingMeta = computed(() => {
  const items = recordingItems.value;
  if (!items.length) return null;

  const playable = items.filter((item) => item.channels.length > 0);
  const referenceItems = playable.length > 0 ? playable : items;
  const first = referenceItems[0]!;

  const fileState =
    items.find((item) => item.fileState === "AVAILABLE")?.fileState ?? first.fileState ?? null;
  const mediaLabel = [first.media, first.mediaSubtype].filter(Boolean).join(" · ");
  const hasAnyDuration = referenceItems.some((item) => item.durationSeconds !== null);
  const totalDurationSeconds = hasAnyDuration
    ? referenceItems.reduce((sum, item) => sum + (item.durationSeconds ?? 0), 0)
    : null;
  const startTime = first.startTime;
  const idLabel =
    referenceItems.length > 1 ? `${first.id} (+${referenceItems.length - 1})` : first.id;
  const allIdsTooltip = referenceItems.map((item) => item.id).join(", ");
  const errorStatuses = [
    ...new Set(items.map((item) => item.recordingErrorStatus).filter((s): s is string => Boolean(s)))
  ];

  return {
    fileState,
    mediaLabel,
    totalDurationSeconds,
    startTime,
    idLabel,
    allIdsTooltip,
    errorStatuses
  };
});

const pcap = computed(() => props.diagnosis?.pcapAnalysis ?? null);
const onlyAnomalousSip = ref(false);
const copiedPcap = ref(false);

const visibleSipMessages = computed(() => {
  if (!onlyAnomalousSip.value) return sipMessages.value;
  return sipMessages.value.filter(
    (msg) => msg.isRetransmission || /^[456]\d{2}$/.test(msg.method) || msg.method === "CANCEL"
  );
});

function pcapBannerClass(status: string): string {
  if (status === "Falla") return "pcap-status-falla";
  if (status === "Anomalía") return "pcap-status-anomalia";
  if (status === "Advertencia" || status === "Sin trazas") return "pcap-status-warn";
  return "pcap-status-ok";
}

function pcapSevClass(sev: PcapFinding["severity"]): string {
  if (sev === "Falla") return "pcap-sev-falla";
  if (sev === "Anomalía") return "pcap-sev-anomalia";
  if (sev === "Advertencia") return "pcap-sev-warn";
  return "pcap-sev-ok";
}

async function copyPcapSummary(): Promise<void> {
  if (!props.diagnosis || !pcap.value) return;
  const lines = [
    `Diagnóstico PCAP / SIP — Conversation ID: ${props.diagnosis.conversationId}`,
    `Estado general: ${pcap.value.overallStatus}`,
    `Resumen: ${pcap.value.summary}`,
    `IP Origen/SBC: ${externalEndpointIps.value.join(", ") || trunkFallbackIps.value.join(", ") || "Sin datos"} · IP Nodo Genesys: ${genesysEndpointIps.value.join(", ") || genesysEndpointDomains.value.join(", ") || "Sin datos"}`,
    `Mensajes: ${pcap.value.stats.totalMessages} (Req: ${pcap.value.stats.requestsCount}, Resp: ${pcap.value.stats.responsesCount}) · Retransmisiones: ${pcap.value.stats.retransmissionsCount} · Errores SIP: ${pcap.value.stats.errorResponsesCount}`,
    `Códecs: ${pcap.value.stats.mediaCodecs.join(", ") || "Sin datos"} · Latencia máx.: ${pcap.value.stats.maxLatencyMs ?? "—"} ms · Pérdida paq.: ${pcap.value.stats.packetLossPercent ?? "—"}%`,
    "",
    "Hallazgos:",
    ...pcap.value.findings.map(
      (f, i) => `${i + 1}. [${f.severity.toUpperCase()} · ${f.category}] ${f.title}\n   Detalle: ${f.detail}\n   Acción: ${f.recommendation}`
    )
  ];
  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    copiedPcap.value = true;
    setTimeout(() => { copiedPcap.value = false; }, 2200);
  } catch { /* ignore clipboard failure */ }
}

function downloadPcapReport(): void {
  if (!props.diagnosis) return;
  const payload = {
    exportedAt: new Date().toISOString(),
    conversationId: props.diagnosis.conversationId,
    conversationStart: props.diagnosis.conversationStart,
    conversationEnd: props.diagnosis.conversationEnd,
    originatingDirection: props.diagnosis.originatingDirection,
    disconnect: props.diagnosis.disconnect,
    minMos: props.diagnosis.minMos,
    minRFactor: props.diagnosis.minRFactor,
    pcapAnalysis: props.diagnosis.pcapAnalysis,
    sipTrace: props.diagnosis.sipTrace
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `pcap-analysis-${props.diagnosis.conversationId}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
</script>

<template>
  <div class="section-title">
    <div><span class="eyebrow">CONVERSATION DETAIL</span><h2>Diagnóstico por Conversation ID</h2></div>
  </div>
  <article class="panel diagnosis-panel">
    <label class="diagnosis-search">
      <span>Conversation ID</span>
      <div>
        <input
          :value="conversationId"
          type="text"
          placeholder="Ejemplo: 12345678-1234-1234-1234-123456789abc"
          @input="emit('update:conversationId', ($event.target as HTMLInputElement).value)"
          @keyup.enter="emit('diagnose')"
        />
        <button class="primary-button" :disabled="loading" @click="emit('diagnose')">
          {{ loading ? "Consultando…" : "Diagnosticar" }}
        </button>
      </div>
    </label>
    <div v-if="error" class="table-message table-error">{{ error }}</div>
    <div v-else-if="diagnosis" class="diagnosis-grid">
      <div><span>Inicio</span><strong>{{ diagnosis.conversationStart ? formatDateTimeMedium(diagnosis.conversationStart) : "Sin datos" }}</strong></div>
      <div><span>Fin</span><strong>{{ diagnosis.conversationEnd ? formatDateTimeMedium(diagnosis.conversationEnd) : "Sin datos" }}</strong></div>
      <div><span>Dirección</span><strong>{{ diagnosis.originatingDirection ?? "Sin datos" }}</strong></div>
      <div><span>Tipo de medio</span><strong>{{ primaryMediaInfo.label }}</strong></div>
      <div><span>Origen</span><strong>{{ diagnosis.source }}</strong></div>
      <div><span>Duración</span><strong>{{ diagnosis.durationSeconds === null ? "Sin datos" : formatWait(diagnosis.durationSeconds) }}</strong></div>
      <div><span>Architect flow</span><strong>{{ diagnosis.architectFlow ?? "Sin datos" }}</strong></div>
      <div><span>SIP / desconexión</span><strong>{{ diagnosis.disconnect.sipCode ?? diagnosis.disconnect.reason ?? "Sin datos" }}</strong></div>
      <div><span>Parte</span><strong>{{ diagnosis.disconnect.party ?? "Sin datos" }}</strong></div>
      <div><span>Colas</span><strong>{{ diagnosis.queues.join(", ") || "Sin datos" }}</strong></div>
      <div class="diagnosis-participants">
        <span>Participantes</span>
        <strong>{{ diagnosis.participants.map((p) => `${p.name} (${p.type})`).join(", ") || "Sin datos" }}</strong>
      </div>
    </div>
    <div v-if="diagnosis" class="diagnosis-recording-panel">
      <article class="panel">
        <div class="panel-heading">
          <div>
            <span class="eyebrow">{{ primaryMediaInfo.isVoice ? "AUDIO · GRABACIÓN REAL" : `MEDIO DIGITAL · ${primaryMediaInfo.raw.toUpperCase()}` }}</span>
            <h3>{{ primaryMediaInfo.isVoice ? "Grabación de la llamada" : "Registro de interacción digital" }} ({{ diagnosis.recordings?.items.length ?? 0 }})</h3>
          </div>
          <AudioLines :size="18" />
        </div>

        <div v-if="diagnosis.recordings && !diagnosis.recordings.available" class="table-message table-error">
          {{ diagnosis.recordings.error ?? "No se pudieron consultar las grabaciones para esta conversación." }}
        </div>
        <div v-else-if="diagnosis.recordings?.pending" class="table-message">
          Genesys Cloud está procesando o transcodificando la grabación. Presiona «Diagnosticar» nuevamente en unos segundos.
        </div>
        <div v-else-if="!diagnosis.recordings?.items.length" class="table-message">
          No hay grabaciones registradas en Genesys Cloud para esta conversación.
        </div>
        <div v-else-if="consolidatedRecordingMeta" class="recording-list">
          <div class="recording-item">
            <div class="recording-meta">
              <span
                class="cipher-chip"
                :class="
                  consolidatedRecordingMeta.fileState === 'AVAILABLE'
                    ? 'recording-state-ok'
                    : consolidatedRecordingMeta.fileState === 'DELETED'
                      ? 'recording-state-error'
                      : 'recording-state-warn'
                "
              >
                Estado: {{ consolidatedRecordingMeta.fileState ?? "Desconocido" }}
              </span>
              <span v-if="consolidatedRecordingMeta.mediaLabel" class="cipher-chip">
                {{ consolidatedRecordingMeta.mediaLabel }}
              </span>
              <span v-if="consolidatedRecordingMeta.totalDurationSeconds !== null" class="cipher-chip">
                Duración: {{ formatWait(consolidatedRecordingMeta.totalDurationSeconds) }}
              </span>
              <span v-if="consolidatedRecordingMeta.startTime" class="cipher-chip">
                Inicio: {{ formatTimeSeconds(consolidatedRecordingMeta.startTime) }}
              </span>
              <span class="cipher-chip" :title="consolidatedRecordingMeta.allIdsTooltip">
                ID: {{ consolidatedRecordingMeta.idLabel }}
              </span>
            </div>

            <div v-if="consolidatedRecordingMeta.errorStatuses.length" class="table-message table-error">
              Error de grabación en Genesys Cloud: {{ consolidatedRecordingMeta.errorStatuses.join(", ") }}
            </div>

            <MergedAudioPlayer
              v-if="primaryMediaInfo.isVoice && playableRecordingSegments.length"
              :segments="playableRecordingSegments"
            />
            <div v-else-if="!primaryMediaInfo.isVoice" class="digital-sections">
              <div
                v-if="diagnosis.participantAttributes && Object.keys(diagnosis.participantAttributes).length"
                class="digital-subpanel"
              >
                <div class="digital-subpanel-head">
                  <span class="eyebrow">PARTICIPANT DATA · FLOW / BOT</span>
                  <strong>{{ Object.keys(diagnosis.participantAttributes).length }} atributos</strong>
                </div>
                <div class="digital-attrs-grid">
                  <div
                    v-for="(val, key) in diagnosis.participantAttributes"
                    :key="key"
                    class="digital-attr-item"
                    :class="{ 'digital-attr-wide': String(val).length > 60 }"
                  >
                    <span class="digital-attr-key">{{ key }}</span>
                    <span class="digital-attr-val">{{ val }}</span>
                  </div>
                </div>
              </div>

              <div class="digital-subpanel">
                <div class="digital-subpanel-head">
                  <span class="eyebrow">TRANSCRIPCIÓN DE LA CONVERSACIÓN</span>
                  <strong>{{ diagnosis.digitalTranscript?.length ?? 0 }} mensajes</strong>
                </div>
                <div v-if="diagnosis.digitalTranscript?.length" class="digital-transcript-list">
                  <div
                    v-for="msg in diagnosis.digitalTranscript"
                    :key="msg.id"
                    class="digital-msg-item"
                    :class="msg.senderType === 'customer' ? 'msg-customer' : 'msg-bot'"
                  >
                    <div class="digital-msg-meta">
                      <strong>{{ msg.sender }} <small>({{ msg.senderType }})</small></strong>
                      <span v-if="msg.timestamp">{{ formatDateTimeMedium(msg.timestamp) }}</span>
                    </div>
                    <p class="digital-msg-text">{{ msg.text }}</p>
                  </div>
                </div>
                <div v-else class="table-message">
                  No hay transcripción de mensajes disponible para esta conversación.
                </div>
              </div>
            </div>
            <div v-else class="table-message">
              <template v-if="consolidatedRecordingMeta.fileState === 'ARCHIVED'">
                La grabación está archivada en almacenamiento frío (ARCHIVED) y requiere restauración en Genesys Cloud para reproducirse.
              </template>
              <template v-else-if="consolidatedRecordingMeta.fileState === 'DELETED'">
                La grabación fue eliminada (DELETED) por política de retención o purga manual.
              </template>
              <template v-else>
                No hay enlace de audio disponible todavía para esta grabación (estado: {{ consolidatedRecordingMeta.fileState ?? "Desconocido" }}).
              </template>
            </div>
          </div>
        </div>
      </article>
    </div>
    <div v-if="diagnosis" class="diagnosis-sip-panel">
      <article class="panel">
        <div class="panel-heading srtp-heading">
          <div>
            <span class="eyebrow">PCAP · ANÁLISIS COMPLETO SIP &amp; RTP</span>
            <h3>Diagnóstico PCAP y flujo SIP ({{ sipMessages.length }} mensajes)</h3>
          </div>
          <div class="da-controls">
            <button
              v-if="pcap"
              type="button"
              class="da-filter-btn"
              @click="copyPcapSummary"
            >
              <Check v-if="copiedPcap" :size="13" />
              <Copy v-else :size="13" />
              {{ copiedPcap ? "Copiado" : "Copiar diagnóstico" }}
            </button>
            <button
              v-if="pcap"
              type="button"
              class="da-filter-btn"
              @click="downloadPcapReport"
            >
              <Download :size="13" />
              Exportar JSON
            </button>
            <GitCommitHorizontal :size="18" />
          </div>
        </div>

        <!-- Resumen ejecutivo del PCAP -->
        <div v-if="pcap" class="pcap-analysis-wrap">
          <div class="pcap-summary-banner" :class="pcapBannerClass(pcap.overallStatus)" role="status">
            <div class="pcap-summary-left">
              <ShieldAlert v-if="pcap.overallStatus === 'Falla' || pcap.overallStatus === 'Anomalía'" :size="18" />
              <AlertTriangle v-else-if="pcap.overallStatus === 'Advertencia' || pcap.overallStatus === 'Sin trazas'" :size="18" />
              <ShieldCheck v-else :size="18" />
              <div>
                <span class="pcap-verdict-badge" :class="pcapBannerClass(pcap.overallStatus)">
                  {{ pcap.overallStatus.toUpperCase() }}
                </span>
                <strong class="pcap-summary-text">{{ pcap.summary }}</strong>
              </div>
            </div>
          </div>

          <!-- Métricas técnicas PCAP / RTP -->
          <div class="pcap-stats-grid">
            <div>
              <span>Paquetes SIP</span>
              <strong>{{ pcap.stats.totalMessages }} ({{ pcap.stats.requestsCount }} req / {{ pcap.stats.responsesCount }} resp)</strong>
            </div>
            <div>
              <span>Retransmisiones</span>
              <strong :class="pcap.stats.retransmissionsCount > 0 ? 'pcap-val-warn' : 'pcap-val-ok'">
                {{ pcap.stats.retransmissionsCount }}
              </strong>
            </div>
            <div>
              <span>Errores SIP (4xx-6xx)</span>
              <strong :class="pcap.stats.errorResponsesCount > 0 ? 'pcap-val-crit' : 'pcap-val-ok'">
                {{ pcap.stats.errorResponsesCount }}
              </strong>
            </div>
            <div>
              <span>Handshake / Cierre</span>
              <strong class="pcap-status-inline">
                <span :class="pcap.stats.handshakeComplete ? 'pcap-val-ok' : 'pcap-val-warn'">
                  <Check v-if="pcap.stats.handshakeComplete" :size="14" />
                  {{ pcap.stats.handshakeComplete ? "200+ACK" : "Sin 200+ACK" }}
                </span>
                <span>·</span>
                <span :class="pcap.stats.cleanBye ? 'pcap-val-ok' : ''">
                  <Check v-if="pcap.stats.cleanBye" :size="14" />
                  {{ pcap.stats.cleanBye ? "BYE 200 OK" : "Sin BYE 200" }}
                </span>
              </strong>
            </div>
            <div>
              <span>Códecs RTP</span>
              <strong>{{ pcap.stats.mediaCodecs.join(", ") || "Sin datos" }}</strong>
            </div>
            <div>
              <span>Latencia máx. / Pérdida</span>
              <strong>
                {{ pcap.stats.maxLatencyMs === null ? "Sin datos" : `${pcap.stats.maxLatencyMs} ms` }}
                ·
                {{ pcap.stats.packetLossPercent === null ? "—" : `${pcap.stats.packetLossPercent}%` }}
              </strong>
            </div>
          </div>

          <!-- Lista de hallazgos: fallas, anomalías y advertencias -->
          <div class="pcap-findings">
            <div
              v-for="finding in pcap.findings"
              :key="finding.id"
              class="pcap-finding-row"
              :class="pcapSevClass(finding.severity)"
            >
              <div class="pcap-finding-head">
                <span class="pcap-sev-pill" :class="pcapSevClass(finding.severity)">{{ finding.severity }}</span>
                <span class="pcap-cat-chip">{{ finding.category }}</span>
                <strong>{{ finding.title }}</strong>
              </div>
              <p class="pcap-finding-detail">{{ finding.detail }}</p>
              <p class="pcap-finding-rec"><strong>Acción:</strong> {{ finding.recommendation }}</p>
            </div>
          </div>
        </div>

        <div v-if="diagnosis.sipTrace && !diagnosis.sipTrace.available && !pcap" class="table-message table-error">
          {{ diagnosis.sipTrace.error ?? "No se pudieron obtener las trazas SIP para esta conversación." }}
        </div>
        <div v-else-if="diagnosis.sipTrace && !diagnosis.sipTrace.available" class="table-message">
          Diagrama SIP no disponible para esta conversación (ver detalle arriba).
        </div>
        <div v-else-if="!sipMessages.length" class="table-message">
          No hay paquetes SIP registrados en Genesys Cloud para esta conversación.
        </div>
        <div v-else class="sip-ladder">
          <div class="sip-toolbar">
            <div v-if="sipCallIds.length" class="sip-callids">
              <span v-for="cid in sipCallIds" :key="cid" class="cipher-chip">Call-ID: {{ cid }}</span>
            </div>
            <button
              v-if="pcap && (pcap.stats.retransmissionsCount > 0 || pcap.stats.errorResponsesCount > 0)"
              type="button"
              class="da-filter-btn"
              :class="{ active: onlyAnomalousSip }"
              @click="onlyAnomalousSip = !onlyAnomalousSip"
            >
              <AlertTriangle :size="13" />
              Solo errores / retransmisiones ({{ sipMessages.filter((m) => m.isRetransmission || /^[456]\d{2}$/.test(m.method) || m.method === 'CANCEL').length }})
            </button>
          </div>
          <div class="sip-endpoints">
            <div class="sip-node">
              <span class="eyebrow">ORIGEN / SBC</span>
              <strong>{{ externalEndpointLabel }}</strong>
              <div v-if="externalEndpointIps.length || trunkFallbackIps.length" class="sip-ip-list">
                <span v-for="ip in externalEndpointIps" :key="ip" class="sip-ip-chip">IP: {{ ip }}</span>
                <span v-for="tip in trunkFallbackIps" :key="tip" class="sip-ip-chip sip-ip-chip-muted">SBC Troncal: {{ tip }}</span>
              </div>
              <span v-else class="sip-ip-empty">IP externa no expuesta en Call-ID / R-URI</span>
            </div>
            <div class="sip-node sip-node-right">
              <span class="eyebrow">GENESYS CLOUD</span>
              <strong>{{ genesysEndpointLabel }}</strong>
              <div v-if="genesysEndpointIps.length || genesysEndpointDomains.length" class="sip-ip-list sip-ip-list-right">
                <span v-for="gip in genesysEndpointIps" :key="gip" class="sip-ip-chip">Nodo SIP: {{ gip }}</span>
                <span v-for="dom in genesysEndpointDomains" :key="dom" class="sip-ip-chip sip-ip-chip-muted">{{ dom }}</span>
              </div>
              <span v-else class="sip-ip-empty">BYOC / Edge Genesys Cloud</span>
            </div>
          </div>

          <div class="sip-rows">
            <div
              v-for="(msg, index) in visibleSipMessages"
              :key="`${msg.id}-${index}`"
              class="sip-row"
              :class="[
                msg.direction === 'inbound_to_genesys' ? 'dir-right' : 'dir-left',
                { 'sip-row-retrans': msg.isRetransmission }
              ]"
            >
              <div class="sip-seq">#{{ index + 1 }}</div>
              <div class="sip-lane">
                <div class="sip-arrow-line" :class="sipToneClass(msg)">
                  <span class="sip-method-pill" :class="sipToneClass(msg)">{{ msg.label }}</span>
                  <span v-if="msg.isRetransmission" class="sip-retrans-badge">RETRANSMISIÓN</span>
                  <span class="sip-arrow-shaft"></span>
                  <span class="sip-arrow-head">{{ msg.direction === "inbound_to_genesys" ? "▶" : "◀" }}</span>
                </div>
                <div class="sip-meta">
                  <span v-if="msg.sourceIp || msg.destinationIp" class="sip-route-ip">
                    {{ msg.sourceIp ?? "SBC" }} → {{ msg.destinationIp ?? "Genesys" }}
                  </span>
                  <span v-if="msg.cseq">CSeq: {{ msg.cseq }}</span>
                  <span v-if="msg.fromUser || msg.toUser">{{ msg.fromUser ?? "—" }} → {{ msg.toUser ?? "—" }}</span>
                  <span v-if="msg.ruri">R-URI: {{ msg.ruri }}</span>
                  <span v-if="msg.userAgent">UA: {{ msg.userAgent }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </article>
    </div>
    <div v-if="diagnosis" class="diagnosis-details">
      <article class="panel">
        <div class="panel-heading diagnosis-timeline-heading">
          <div><span class="eyebrow">PARTICIPANTES · SESIONES</span><h3>Línea de tiempo (Conversation Timeline)</h3></div>
          <div class="diagnosis-timeline-summary">
            <div class="diagnosis-mos">
              <span>MOS mínimo</span>
              <strong>{{ diagnosis.minMos === null ? "Sin datos" : diagnosis.minMos.toFixed(2) }}</strong>
            </div>
            <Users :size="18" />
          </div>
        </div>
        <div v-if="timelineModel && timelineModel.lanes.length" class="gc-timeline-wrap">
          <div v-for="lane in timelineModel.lanes" :key="lane.key" class="gc-tl-row">
            <div class="gc-tl-label">
              <strong>{{ lane.participantName }}</strong>
              <span>{{ lane.participantType }} · {{ lane.mediaType }}{{ lane.direction ? ` · ${lane.direction}` : "" }}</span>
            </div>
            <div class="gc-tl-track">
              <div
                v-for="(bar, idx) in lane.bars"
                :key="`${lane.key}-${idx}`"
                class="gc-tl-bar"
                :style="{ left: `${bar.leftPct}%`, width: `${bar.widthPct}%`, backgroundColor: bar.color }"
                :title="bar.tooltip"
              >
                <span v-if="bar.showText">{{ bar.label }}</span>
              </div>
            </div>
          </div>
          <div class="gc-tl-axis">
            <div class="gc-tl-label"></div>
            <div class="gc-tl-ticks">
              <span v-for="t in timelineModel.ticks" :key="t.pct" :style="{ left: `${t.pct}%` }">{{ t.label }}</span>
            </div>
          </div>
        </div>
        <div v-for="participant in diagnosis.participants" :key="participant.participantId ?? participant.name" class="diagnosis-participant">
          <strong>{{ participant.name }} · {{ participant.type }}</strong>
          <div v-for="session in participant.sessions" :key="session.sessionId ?? `${participant.name}-${session.direction}`" class="diagnosis-session">
            <span>{{ session.direction ?? "Sin dirección" }} · {{ session.mediaType ?? "Sin medio" }} · {{ session.provider ?? "Sin proveedor" }}</span>
            <small>{{ session.ani ? `ANI ${session.ani}` : "" }} {{ session.dnis ? `· DNI ${session.dnis}` : "" }}</small>
            <div v-for="(segment, index) in session.segments" :key="`${session.sessionId}-${index}`" class="diagnosis-segment">
              <strong>{{ segment.segmentType }}</strong>
              <span>{{ segment.start ? formatTimeSeconds(segment.start) : "Sin inicio" }}</span>
              <span v-if="segment.queueName">Cola {{ segment.queueName }}</span>
              <span v-if="segment.disconnectType">Desconexión {{ segment.disconnectType }}</span>
              <span v-if="segment.wrapUpCode">Wrap-up {{ segment.wrapUpCode }}</span>
            </div>
          </div>
        </div>
      </article>
    </div>
    <div v-else class="table-message">Ingrese el ID exacto de una conversación para consultar participantes, colas y motivo de desconexión.</div>
  </article>
</template>
