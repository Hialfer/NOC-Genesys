export interface Organization {
  id: string;
  nombre: string;
  region: string;
  ambiente: string;
  estadoBase?: string;
  notas?: string;
  credentialConfigured: boolean;
}

export interface OrganizationRecord extends Organization {
  credentialConfigured: boolean;
}
