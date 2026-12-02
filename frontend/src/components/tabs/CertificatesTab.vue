<script setup lang="ts">
import { computed, ref } from "vue";
import { AlertTriangle, ShieldCheck, X } from "@lucide/vue";
import type { CertificateAuthority } from "../../types";
import { formatDateMedium } from "../../utils/formatters";
import MetricCard from "../MetricCard.vue";

const props = defineProps<{
  certificates: CertificateAuthority[];
  loading: boolean;
  error: string;
}>();

const certificateSearch = ref("");

const warningCount = computed(
  () => props.certificates.filter((certificate) => certificate.severity === "Advertencia").length
);
const urgentCount = computed(
  () => props.certificates.filter((certificate) => certificate.severity === "Urgente").length
);
const expiredCount = computed(
  () => props.certificates.filter((certificate) => certificate.severity === "Expirado").length
);

const filteredCertificates = computed(() => {
  const query = certificateSearch.value.trim().toLocaleLowerCase();
  return props.certificates.filter(
    (certificate) =>
      !query ||
      certificate.name.toLocaleLowerCase().includes(query) ||
      certificate.subject?.toLocaleLowerCase().includes(query)
  );
});
</script>

<template>
  <div class="section-title">
    <div><span class="eyebrow">PKI · CERTIFICATE AUTHORITIES</span><h2>Certificados</h2></div>
    <label class="srtp-search">
      <span>Buscar certificado</span>
      <input v-model="certificateSearch" type="search" placeholder="Nombre o asunto" />
    </label>
  </div>
  <div class="metrics-grid">
    <MetricCard label="Total certificados" :value="error ? (/permiso/i.test(error) ? 'Sin permisos' : 'Sin datos') : certificates.length" :icon="ShieldCheck" />
    <MetricCard label="Advertencia ≤ 20 días" :value="error ? (/permiso/i.test(error) ? 'Sin permisos' : 'Sin datos') : warningCount" :icon="AlertTriangle" tone="amber" />
    <MetricCard label="Urgentes ≤ 15 días" :value="error ? (/permiso/i.test(error) ? 'Sin permisos' : 'Sin datos') : urgentCount" :icon="AlertTriangle" tone="red" />
    <MetricCard label="Expirados" :value="error ? (/permiso/i.test(error) ? 'Sin permisos' : 'Sin datos') : expiredCount" :icon="X" tone="red" />
  </div>
  <article class="panel table-panel full-panel srtp-panel">
    <div class="panel-heading"><div><span class="eyebrow">GENESYS CLOUD</span><h3>Autoridades de certificados</h3></div><ShieldCheck :size="18" /></div>
    <div v-if="loading" class="table-message">Consultando certificados…</div>
    <div v-else-if="error" class="table-message table-error">{{ error }}</div>
    <div v-else-if="filteredCertificates.length === 0" class="table-message">No hay certificados que coincidan con la búsqueda.</div>
    <div v-else class="data-table certificate-table">
      <div class="table-head"><span>Nombre</span><span>Expiración</span><span>Días restantes</span><span>Estado</span><span>Emisor</span></div>
      <div v-for="certificate in filteredCertificates" :key="certificate.id" class="table-row certificate-row">
        <div>
          <strong>{{ certificate.name }}</strong>
          <span class="trunk-state">{{ certificate.subject ?? "Asunto no disponible" }}</span>
        </div>
        <span>{{ certificate.expirationDate ? formatDateMedium(certificate.expirationDate) : "Sin datos" }}</span>
        <strong :class="{ 'certificate-urgent': certificate.severity === 'Urgente', 'certificate-warning': certificate.severity === 'Advertencia' }">
          {{
            certificate.daysRemaining === null
              ? "Sin datos"
              : certificate.daysRemaining < 0
                ? `${Math.abs(certificate.daysRemaining)} días vencido`
                : `${certificate.daysRemaining} días`
          }}
        </strong>
        <span class="certificate-severity" :class="`certificate-${certificate.severity.toLocaleLowerCase()}`">{{ certificate.severity }}</span>
        <span>{{ certificate.issuer ?? "Sin datos" }}</span>
      </div>
    </div>
  </article>
  <p class="disclaimer"><AlertTriangle :size="14" /> Advertencia: entre 16 y 20 días. Urgente: 15 días o menos. Expirados: vencidos.</p>
</template>
