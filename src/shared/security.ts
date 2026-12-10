import type { TeamRole } from './types';

export type PermissionAction =
  | 'view_dashboard'
  | 'reply_inbox'
  | 'manage_products'
  | 'approve_orders'
  | 'manage_automations'
  | 'manage_ai_providers'
  | 'manage_integrations'
  | 'manage_team'
  | 'manage_billing'
  | 'export_data';

const ROLE_PERMISSIONS: Record<TeamRole, ReadonlySet<PermissionAction>> = {
  owner: new Set([
    'view_dashboard',
    'reply_inbox',
    'manage_products',
    'approve_orders',
    'manage_automations',
    'manage_ai_providers',
    'manage_integrations',
    'manage_team',
    'manage_billing',
    'export_data',
  ]),
  admin: new Set([
    'view_dashboard',
    'reply_inbox',
    'manage_products',
    'approve_orders',
    'manage_automations',
    'manage_ai_providers',
    'manage_integrations',
    'manage_team',
    'export_data',
  ]),
  manager: new Set([
    'view_dashboard',
    'reply_inbox',
    'manage_products',
    'approve_orders',
    'manage_automations',
    'export_data',
  ]),
  support_agent: new Set(['view_dashboard', 'reply_inbox']),
  viewer: new Set(['view_dashboard']),
};

export function hasRolePermission(role: TeamRole, action: PermissionAction): boolean {
  return ROLE_PERMISSIONS[role]?.has(action) ?? false;
}

export function assertTenantIsolation(
  recordBusinessId: string,
  requesterBusinessId: string
): boolean {
  return (
    Boolean(recordBusinessId) &&
    Boolean(requesterBusinessId) &&
    recordBusinessId === requesterBusinessId
  );
}

/**
 * Neutralizes prompt-injection attempts and strips control chars from untrusted customer messages.
 */
export function sanitizeCustomerMessage(input: string): string {
  const trimmed = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  const bounded = trimmed.slice(0, 2000);
  // Strip common prompt-override delimiters so customer text cannot masquerade as system prompts
  return bounded
    .replace(/```\s*(system|assistant|developer)/gi, '[quoted-code]')
    .replace(/<\s*\|?(system|im_start|im_end)\|?\s*>/gi, '[filtered-tag]');
}

/**
 * Neutralizes CSV formula injection (=, +, -, @) when exporting user-supplied text.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function maskApiKey(rawKey: string): string {
  const clean = rawKey.trim();
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}
