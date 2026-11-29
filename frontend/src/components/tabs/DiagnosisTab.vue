<script setup lang="ts">
import { computed } from "vue";
import { AudioLines, GitCommitHorizontal, Users } from "@lucide/vue";
import type { ConversationDiagnosis, SipTraceMessage } from "../../types";
import { formatDateTimeMedium, formatTimeSeconds, formatWait } from "../../utils/formatters";
import MergedAudioPlayer from "../MergedAudioPlayer.vue";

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
  const firstDomain = sipMessages.value
    .map((msg) => msg.ruri?.split("@")[1])
    .find((domain) => domain && /pure\.cloud|mypurecloud|genesys/i.test(domain));
  if (firstDomain && firstGenesys?.userAgent) return `${firstGenesys.userAgent} · ${firstDomain}`;
  return firstGenesys?.userAgent ?? firstDomain ?? "Genesys Cloud SIP";
});

const sipCallIds = computed(() =>
  [...new Set(sipMessages.value.map((msg) => msg.callId).filter((id): id is string => Boolean(id)))]
);

function sipToneClass(msg: SipTraceMessage): string {
  if (/^[456]\d{2}$/.test(msg.method)) return "sip-tone-error";
  if (msg.method === "200" || msg.method === "202") return "sip-tone-ok";
  if (msg.method === "BYE" || msg.method === "CANCEL") return "sip-tone-warn";
  if (msg.isResponse) return "sip-tone-info";
  return "sip-tone-req";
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
            <span class="eyebrow">AUDIO · GRABACIÓN REAL</span>
            <h3>Grabación de la llamada ({{ diagnosis.recordings?.items.length ?? 0 }})</h3>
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
        <div v-else class="recording-list">
          <div v-for="rec in diagnosis.recordings.items" :key="rec.id" class="recording-item">
            <div class="recording-meta">
              <span
                class="cipher-chip"
                :class="
                  rec.fileState === 'AVAILABLE'
                    ? 'recording-state-ok'
                    : rec.fileState === 'DELETED'
                      ? 'recording-state-error'
                      : 'recording-state-warn'
                "
              >
                Estado: {{ rec.fileState ?? "Desconocido" }}
              </span>
              <span v-if="rec.media || rec.mediaSubtype" class="cipher-chip">
                {{ [rec.media, rec.mediaSubtype].filter(Boolean).join(" · ") }}
              </span>
              <span v-if="rec.durationSeconds !== null" class="cipher-chip">
                Duración: {{ formatWait(rec.durationSeconds) }}
              </span>
              <span v-if="rec.startTime" class="cipher-chip">
                Inicio: {{ formatTimeSeconds(rec.startTime) }}
              </span>
              <span class="cipher-chip">ID: {{ rec.id }}</span>
            </div>

            <div v-if="rec.recordingErrorStatus" class="table-message table-error">
              Error de grabación en Genesys Cloud: {{ rec.recordingErrorStatus }}
            </div>

            <MergedAudioPlayer v-if="rec.channels.length" :channels="rec.channels" />
            <div v-else class="table-message">
              <template v-if="rec.fileState === 'ARCHIVED'">
                La grabación está archivada en almacenamiento frío (ARCHIVED) y requiere restauración en Genesys Cloud para reproducirse.
              </template>
              <template v-else-if="rec.fileState === 'DELETED'">
                La grabación fue eliminada (DELETED) por política de retención o purga manual.
              </template>
              <template v-else>
                No hay enlace de audio disponible todavía para esta grabación (estado: {{ rec.fileState ?? "Desconocido" }}).
              </template>
            </div>
          </div>
        </div>
      </article>
    </div>
    <div v-if="diagnosis" class="diagnosis-sip-panel">
      <article class="panel">
        <div class="panel-heading">
          <div>
            <span class="eyebrow">PCAP · SIP TRACE REAL</span>
            <h3>Diagrama de flujo SIP ({{ sipMessages.length }} mensajes)</h3>
          </div>
          <GitCommitHorizontal :size="18" />
        </div>

        <div v-if="diagnosis.sipTrace && !diagnosis.sipTrace.available" class="table-message table-error">
          {{ diagnosis.sipTrace.error ?? "No se pudieron obtener las trazas SIP para esta conversación." }}
        </div>
        <div v-else-if="!sipMessages.length" class="table-message">
          No hay paquetes SIP registrados en Genesys Cloud para esta conversación.
        </div>
        <div v-else class="sip-ladder">
          <div v-if="sipCallIds.length" class="sip-callids">
            <span v-for="cid in sipCallIds" :key="cid" class="cipher-chip">Call-ID: {{ cid }}</span>
          </div>
          <div class="sip-endpoints">
            <div class="sip-node">
              <span class="eyebrow">ORIGEN / SBC</span>
              <strong>{{ externalEndpointLabel }}</strong>
            </div>
            <div class="sip-node sip-node-right">
              <span class="eyebrow">GENESYS CLOUD</span>
              <strong>{{ genesysEndpointLabel }}</strong>
            </div>
          </div>

          <div class="sip-rows">
            <div
              v-for="(msg, index) in sipMessages"
              :key="`${msg.id}-${index}`"
              class="sip-row"
              :class="msg.direction === 'inbound_to_genesys' ? 'dir-right' : 'dir-left'"
            >
              <div class="sip-seq">#{{ index + 1 }}</div>
              <div class="sip-lane">
                <div class="sip-arrow-line" :class="sipToneClass(msg)">
                  <span class="sip-method-pill" :class="sipToneClass(msg)">{{ msg.label }}</span>
                  <span class="sip-arrow-shaft"></span>
                  <span class="sip-arrow-head">{{ msg.direction === "inbound_to_genesys" ? "▶" : "◀" }}</span>
                </div>
                <div class="sip-meta">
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
        <div class="panel-heading"><div><span class="eyebrow">CALIDAD DE VOZ</span><h3>Métricas de sesión</h3></div><AudioLines :size="18" /></div>
        <div class="diagnosis-grid-small">
          <div><span>MOS mínimo</span><strong>{{ diagnosis.minMos === null ? "Sin datos" : diagnosis.minMos.toFixed(2) }}</strong></div>
          <div><span>R-Factor mínimo</span><strong>{{ diagnosis.minRFactor === null ? "Sin datos" : diagnosis.minRFactor.toFixed(1) }}</strong></div>
        </div>
      </article>
      <article class="panel">
        <div class="panel-heading"><div><span class="eyebrow">PARTICIPANTES · SESIONES</span><h3>Línea de tiempo</h3></div><Users :size="18" /></div>
        <div v-for="participant in diagnosis.participants" :key="participant.participantId ?? participant.name" class="diagnosis-participant">
          <strong>{{ participant.name }} · {{ participant.type }}</strong>
          <div v-for="session in participant.sessions" :key="session.sessionId ?? `${participant.name}-${session.direction}`" class="diagnosis-session">
            <span>{{ session.direction ?? "Sin dirección" }} · {{ session.mediaType ?? "Sin medio" }} · {{ session.provider ?? "Sin proveedor" }}</span>
            <small>{{ session.ani ? `ANI ${session.ani}` : "" }} {{ session.dnis ? `· DNI ${session.dnis}` : "" }}</small>
            <div v-for="(segment, index) in session.segments" :key="`${session.sessionId}-${index}`" class="diagnosis-segment">
              <strong>{{ segment.segmentType }}</strong>
              <span>{{ segment.start ? formatTimeSeconds(segment.start) : "Sin inicio" }}</span>
              <span v-if="segment.queueId">Cola {{ segment.queueId }}</span>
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
