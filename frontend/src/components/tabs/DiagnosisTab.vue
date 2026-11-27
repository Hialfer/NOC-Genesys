<script setup lang="ts">
import { AudioLines, Users } from "@lucide/vue";
import type { ConversationDiagnosis } from "../../types";
import { formatDateTimeMedium, formatTimeSeconds, formatWait } from "../../utils/formatters";

defineProps<{
  conversationId: string;
  diagnosis: ConversationDiagnosis | null;
  loading: boolean;
  error: string;
}>();

const emit = defineEmits<{
  "update:conversationId": [value: string];
  diagnose: [];
}>();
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
