export type ServiceStatus = "Operativo" | "Degradado" | "Crítico" | "Sin datos";

export interface MonitoringSnapshot {
  organizationId: string;
  generatedAt: string;
  overallStatus: ServiceStatus;
  summary: {
    waitingInteractions: number;
    maxWaitSeconds: number;
    averageAnswerSeconds: number;
    averageHandleSeconds: number;
    slaPercent: number | null;
    interactingCalls: number;
    offeredCalls: number;
    answeredCalls: number;
    abandonedCalls: number;
    inboundCalls: number;
    outboundCalls: number;
    inboundRealTimeCalls: number | null;
    outboundRealTimeCalls: number | null;
    realTimeCallsError: string | null;
    agents: {
      available: number;
      onCall: number;
      onBreak: number;
      acw: number;
    };
  };
  criticalQueues: Array<{
    queueId: string;
    name: string;
    waiting: number;
    longestWaitingSeconds: number;
    slaPercent: number | null;
    availableAgents: number;
    interactingAgents: number;
    onBreakAgents: number;
    acwAgents: number;
  }>;
  telephony: {
    dataSource: "Genesys Cloud" | "Sin datos" | "Sin permisos";
    platformRegion: string;
    mosAverage: number | null;
    jitterMs: number | null;
    latencyMs: number | null;
    packetLossPercent: number | null;
    sipTrunks: Array<{
      trunkId?: string;
      name: string;
      trunkType?: string | null;
      trunkBaseName?: string | null;
      inherited?: boolean;
      status: ServiceStatus;
      concurrentChannels: number | null;
      inboundCalls?: number | null;
      outboundCalls?: number | null;
      maxConcurrentCalls?: number | null;
      saturationPercent?: number | null;
      qosMismatchCount?: number | null;
      connected?: boolean | null;
      sipServers?: string[];
      transport?: string | null;
      maxCallRate?: string | null;
      terminationFqdn?: string | null;
      ringback?: boolean;
      disconnectIdleRtp?: boolean;
      preferredCodecs?: string[];
      prioritizedSrtpCipherSuites?: string[];
      source: "Genesys Cloud";
    }>;
    edges: Array<{ name: string; status: ServiceStatus; region: string }>;
  };
  integrations: {
    services: Array<{
      name: string;
      status: ServiceStatus;
      successPercent: number | null;
      latencyMs: number | null;
      errors429: number;
      errors5xx: number;
    }>;
    rateLimits: {
      requestsPerMinute: number;
      limitPerMinute: number | null;
      errors429: number;
      errors5xx: number;
      windowStartedAt: string;
    };
  };
  alerts: Array<{
    id: string;
    severity: "Info" | "Advertencia" | "Crítica";
    time: string;
    component: string;
    message: string;
  }>;
  recentChanges: Array<{
    id: string;
    time: string;
    category: "Architect" | "Call Route" | "Data Table" | "Trunk" | "Edge" | "OAuth";
    action: string;
    detail: string;
  }>;
}
