import type { Language } from './types';

export interface AuthUserProfileInput {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  photoURL?: string | null;
  provider?: string | null;
  preferredLanguage: Language;
}

export type ProtectedUserRole = 'STORE_OWNER' | 'STAFF' | 'ADMIN' | 'SUPER_ADMIN';
export type UserAccountStatusValue = 'active' | 'pending' | 'suspended' | 'deactivated';

export interface UserProfileWritePlan<TTimestamp> {
  mode: 'create' | 'merge_update';
  userDocData: Record<string, unknown>;
  privateInfoData: Record<string, unknown>;
  displayName: string;
  email: string;
  provider: string;
  resolvedRole: ProtectedUserRole;
  resolvedAccountStatus: UserAccountStatusValue;
  serverCreatedAt?: TTimestamp;
}

function clampString(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

/**
 * Pure, idempotent user profile write planner.
 * Guarantees:
 * 1. First-time creation initializes `role: 'STORE_OWNER'` and `accountStatus: 'active'` (never self-escalates).
 * 2. Subsequent logins/updates NEVER overwrite existing `role`, `accountStatus`, `status`, `createdAt`,
 *    `activeBusinessId`, or `suspendedReason`.
 * 3. Uses `setDoc(..., { merge: true })` safely while keeping field sizes within Firestore rules limits.
 */
export function buildUserProfileWritePlan<TTimestamp>(params: {
  user: AuthUserProfileInput;
  existingDoc?: Record<string, unknown> | null;
  nowTimestamp: TTimestamp;
}): UserProfileWritePlan<TTimestamp> {
  const { user, existingDoc, nowTimestamp } = params;
  const email = clampString(user.email || 'user@orderpilot.local', 254).toLowerCase();
  const fallbackName = email.includes('@') ? email.split('@')[0] : 'Store Owner';
  const displayName = clampString(user.displayName || fallbackName || 'Store Owner', 120) || 'Store Owner';
  const photoURL = clampString(user.photoURL || '', 500);
  const provider = clampString(user.provider || 'password', 64) || 'password';
  const preferredLanguage: Language =
    user.preferredLanguage === 'ar' || user.preferredLanguage === 'fr' || user.preferredLanguage === 'en'
      ? user.preferredLanguage
      : 'ar';

  if (!existingDoc) {
    return {
      mode: 'create',
      displayName,
      email,
      provider,
      resolvedRole: 'STORE_OWNER',
      resolvedAccountStatus: 'active',
      userDocData: {
        uid: user.uid,
        email,
        displayName,
        ...(photoURL ? { photoURL } : {}),
        provider,
        preferredLanguage,
        role: 'STORE_OWNER',
        accountStatus: 'active',
        status: 'active',
        createdAt: nowTimestamp,
        updatedAt: nowTimestamp,
      },
      privateInfoData: {
        email,
        updatedAt: nowTimestamp,
      },
    };
  }

  // Existing user: preserve existing role, accountStatus, status, activeBusinessId, suspendedReason, createdAt.
  const existingRole =
    typeof existingDoc.role === 'string' &&
    (['STORE_OWNER', 'STAFF', 'ADMIN', 'SUPER_ADMIN'] as const).includes(
      existingDoc.role as ProtectedUserRole
    )
      ? (existingDoc.role as ProtectedUserRole)
      : 'STORE_OWNER';

  const existingAccountStatus =
    typeof existingDoc.accountStatus === 'string' &&
    (['active', 'pending', 'suspended', 'deactivated'] as const).includes(
      existingDoc.accountStatus as UserAccountStatusValue
    )
      ? (existingDoc.accountStatus as UserAccountStatusValue)
      : 'active';

  const mergeDocData: Record<string, unknown> = {
    displayName,
    email,
    provider,
    preferredLanguage,
    updatedAt: nowTimestamp,
  };
  if (photoURL) {
    mergeDocData.photoURL = photoURL;
  }

  return {
    mode: 'merge_update',
    displayName,
    email,
    provider,
    resolvedRole: existingRole,
    resolvedAccountStatus: existingAccountStatus,
    userDocData: mergeDocData,
    privateInfoData: {
      email,
      updatedAt: nowTimestamp,
    },
  };
}
