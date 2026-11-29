export type ServiceStatus = "Operativo" | "Degradado" | "Crítico" | "Sin datos";

export interface Organization {
  id: string;
  nombre: string;
  region: string;
  ambiente: string;
  estadoBase?: string;
  notas?: string;
  credentialConfigured: boolean;
}

export interface CertificateAuthority {
  id: string;
  name: string;
  trunkType?: string | null;
  state: string;
  subject: string | null;
  issuer: string | null;
  validFrom: string | null;
  expirationDate: string | null;
  daysRemaining: number | null;
  severity: "Operativo" | "Advertencia" | "Urgente" | "Expirado" | "Sin datos";
  source: "Genesys Cloud";
}

export interface SrtpCipherTrunk {
  trunkId: string;
  trunkName: string;
  trunkType: string | null;
  trunkBaseId: string | null;
  trunkBaseName: string | null;
  prioritizedSrtpCipherSuites: string[];
  inherited: boolean;
  source: "Genesys Cloud";
  inService: boolean;
  enabled: boolean;
  connected: boolean | null;
}

export interface RunbooksData {
  runbooks: Array<{ title: string; trigger: string; steps: string[] }>;
  escalation: {
    technicalContacts: string[];
    sipProvider?: string;
    supportAccountId?: string;
    notes?: string;
  };
}

export interface SipTraceMessage {
  id: string;
  method: string;
  label: string;
  isResponse: boolean;
  direction: "inbound_to_genesys" | "outbound_from_genesys";
  fromUser: string | null;
  toUser: string | null;
  ruri: string | null;
  callId: string | null;
  cseq: string | null;
  userAgent: string | null;
}

export interface ConversationDiagnosis {
  conversationId: string;
  source: "Genesys Cloud";
  conversationStart: string | null;
  conversationEnd: string | null;
  originatingDirection: string | null;
  divisionIds: string[];
  minMos: number | null;
  minRFactor: number | null;
  queues: string[];
  participants: Array<{
    name: string;
    type: string;
    participantId: string | null;
    sessions: Array<{
      sessionId: string | null;
      direction: string | null;
      mediaType: string | null;
      provider: string | null;
      ani: string | null;
      dnis: string | null;
      remoteName: string | null;
      minMos: number | null;
      minRFactor: number | null;
      maxLatencyMs: number | null;
      codecs: string[];
      segments: Array<{
        segmentType: string;
        start: string | null;
        end: string | null;
        queueId: string | null;
        disconnectType: string | null;
        wrapUpCode: string | null;
      }>;
    }>;
  }>;
  durationSeconds: number | null;
  architectFlow: string | null;
  disconnect: {
    reason: string | null;
    sipCode: number | null;
    party: string | null;
  };
  sipTrace?: {
    available: boolean;
    error: string | null;
    messages: SipTraceMessage[];
  };
  recordings?: {
    available: boolean;
    pending: boolean;
    error: string | null;
    items: Array<{
      id: string;
      fileState: string | null;
      media: string | null;
      mediaSubtype: string | null;
      startTime: string | null;
      endTime: string | null;
      durationSeconds: number | null;
      recordingErrorStatus: string | null;
      channels: Array<{
        channel: string;
        label: string;
        mediaUri: string;
      }>;
    }>;
  };
  rawAvailable: boolean;
}

export interface DataActionSummary {
  id: string;
  name: string;
  category: string;
  integrationId: string | null;
  version: number | null;
  secure: boolean;
  successPercent: number | null;
  executions: number | null;
  errorCount: number | null;
  averageDurationSeconds: number | null;
  percent95DurationSeconds: number | null;
  percent99DurationSeconds: number | null;
  errors429: number | null;
  errors5xx: number | null;
  errorPercent: number | null;
  errorStatuses: string[];
}

export interface DataActionCategorySummary {
  name: string;
  count: number;
  executions: number | null;
  errorCount: number | null;
  averageDurationSeconds: number | null;
  percent95DurationSeconds: number | null;
  percent99DurationSeconds: number | null;
  errorPercent: number | null;
  errors429: number | null;
  errors5xx: number | null;
}

export interface OAuthClientSummary {
  id: string;
  name: string;
  description: string | null;
  state: string;
  authorizedGrantType: string;
  accessTokenValiditySeconds: number | null;
  allowedIPAddresses: string[];
  registeredRedirectUri: string[];
  roles: string[];
  allDivisions: boolean;
  dateModified: string | null;
  serviceUsage: string;
  securityRisk: "Crítico" | "Advertencia" | "Seguro";
  riskReasons: string[];
}

export interface PlatformHealthSummary {
  region: string;
  oauthStatus: "Operativo" | "Degradado" | "Sin datos";
  oauthExpiresInSeconds: number | null;
  inventoryLatencyMs: number;
  http429: number | null;
  http500: number | null;
  http502: number | null;
  http503: number | null;
  http504: number | null;
  timeoutCount: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
}

export interface DataActionsData {
  total: number;
  categories: DataActionCategorySummary[];
  actions: DataActionSummary[];
  summary: {
    executions: number | null;
    errorCount: number | null;
    averageDurationSeconds: number | null;
    percent95DurationSeconds: number | null;
    percent99DurationSeconds: number | null;
    errorPercent: number | null;
    errors429: number | null;
    errors5xx: number | null;
  };
  platformHealth: PlatformHealthSummary;
  oauthClients: OAuthClientSummary[];
  oauthError: string | null;
}

export interface WallboardQueueSummary {
  name: string;
  waiting: number;
  longestWaitingSeconds: number;
  slaPercent: number | null;
  availableAgents: number;
  interactingAgents: number;
}

export interface WallboardCard {
  organizationId: string;
  organizationName: string;
  region: string;
  ambiente: string;
  overallStatus: ServiceStatus;
  generatedAt: string | null;
  slaPercent: number | null;
  waitingInteractions: number;
  maxWaitSeconds: number;
  averageAnswerSeconds: number;
  averageHandleSeconds: number;
  interactingCalls: number;
  offeredCalls: number;
  answeredCalls: number;
  abandonedCalls: number;
  inboundCalls: number;
  outboundCalls: number;
  agents: {
    available: number;
    onCall: number;
    onBreak: number;
    acw: number;
  };
  mosAverage: number | null;
  latencyMs: number | null;
  packetLossPercent: number | null;
  telephonyDataSource?: "Genesys Cloud" | "Sin permisos" | "Sin datos";
  trunksTotal: number;
  trunksOperative: number;
  edgesTotal: number;
  edgesOperative: number;
  errors429: number;
  errors5xx: number;
  alertsCount: number;
  criticalAlertsCount: number;
  alerts: MonitoringSnapshot["alerts"];
  topQueues: WallboardQueueSummary[];
  error?: string;
}

export interface MonitoringSnapshot {
  organizationId: string;
  generatedAt: string;
  overallStatus: ServiceStatus;
  summary: {
    waitingInteractions: number;
    maxWaitSeconds: number;
    averageAnswerSeconds?: number;
    averageHandleSeconds?: number;
    slaPercent: number | null;
    interactingCalls: number;
    offeredCalls?: number;
    answeredCalls?: number;
    abandonedCalls?: number;
    inboundCalls: number;
    outboundCalls: number;
    inboundRealTimeCalls: number | null;
    outboundRealTimeCalls: number | null;
    realTimeCallsError: string | null;
    agents: { available: number; onCall: number; onBreak: number; acw: number };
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
      errors429?: number;
      errors5xx?: number;
    }>;
    rateLimits: {
      requestsPerMinute: number | null;
      limitPerMinute: number | null;
      errors429: number | null;
      errors5xx: number | null;
      windowStartedAt?: string;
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
