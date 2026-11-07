import { entra } from './entra.ts';
import { keycloak } from './keycloak.ts';
import { generic } from './generic.ts';
import type { ProviderAdapter } from './types.ts';

export const providers: Record<string, ProviderAdapter> = { entra, keycloak, generic };

export function getProvider(id: string): ProviderAdapter {
  return providers[id] ?? generic;
}

export function listProviders() {
  return Object.values(providers).map((p) => ({
    id: p.id,
    label: p.label,
    description: p.description,
    oidc: { fields: p.oidc.fields, defaults: p.oidc.defaults, capabilities: p.oidc.capabilities },
    saml: { fields: p.saml.fields, defaults: p.saml.defaults },
  }));
}

export type * from './types.ts';
