import { maskApiKey } from '../shared/security';
import { deleteServerDoc, getServerDoc, getServerDocs, setServerDoc } from './firestoreRest';
import { getEnvVar } from './runtimeEnv';

export interface EncryptedSecret {
  iv: string;
  tag: string;
  ciphertext: string;
  masked: string;
}

interface StoredBusinessSecretDoc {
  businessId: string;
  providerId: string;
  encrypted: EncryptedSecret;
  updatedAt: string;
}

const BUSINESS_SECRETS_COLLECTION = 'businessSecrets';

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function fromHex(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Invalid hex payload in encrypted secret.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function getAesKey(usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const envSecret = (getEnvVar('API_KEY_ENCRYPTION_SECRET') || '').trim();
  if (envSecret.length < 16) {
    throw new Error(
      'API_KEY_ENCRYPTION_SECRET is missing or shorter than 16 characters. Refusing unauthenticated or ephemeral encryption.'
    );
  }
  const rawMaterial = new TextEncoder().encode(envSecret);
  const digest = await crypto.subtle.digest('SHA-256', rawMaterial);
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

function secretDocId(businessId: string, providerId: string): string {
  return `${businessId.trim()}:${providerId.trim()}`;
}

export async function encryptSecret(plainText: string): Promise<EncryptedSecret> {
  const clean = plainText.trim();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await getAesKey('encrypt');
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    key,
    new TextEncoder().encode(clean)
  );
  const full = new Uint8Array(encryptedBuf);
  const tagOffset = Math.max(0, full.length - 16);
  const ciphertextBytes = full.slice(0, tagOffset);
  const tagBytes = full.slice(tagOffset);

  return {
    iv: toHex(iv),
    tag: toHex(tagBytes),
    ciphertext: toHex(ciphertextBytes),
    masked: maskApiKey(clean),
  };
}

export async function decryptSecret(entry: EncryptedSecret): Promise<string> {
  const iv = fromHex(entry.iv);
  const ciphertextBytes = fromHex(entry.ciphertext);
  const tagBytes = fromHex(entry.tag);
  const combined = new Uint8Array(ciphertextBytes.length + tagBytes.length);
  combined.set(ciphertextBytes, 0);
  combined.set(tagBytes, ciphertextBytes.length);

  const key = await getAesKey('decrypt');
  const decryptedBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv), tagLength: 128 },
    key,
    combined
  );
  return new TextDecoder().decode(decryptedBuf);
}

export async function saveBusinessProviderKey(
  businessId: string,
  providerId: string,
  plainKey: string
): Promise<{ masked: string }> {
  const encrypted = await encryptSecret(plainKey);
  const doc: StoredBusinessSecretDoc = {
    businessId,
    providerId,
    encrypted,
    updatedAt: new Date().toISOString(),
  };
  await setServerDoc(BUSINESS_SECRETS_COLLECTION, secretDocId(businessId, providerId), doc);
  return { masked: encrypted.masked };
}

export async function getBusinessProviderKey(
  businessId: string,
  providerId: string
): Promise<string | null> {
  const entry = await getServerDoc<StoredBusinessSecretDoc>(
    BUSINESS_SECRETS_COLLECTION,
    secretDocId(businessId, providerId)
  );
  if (!entry || entry.businessId !== businessId || !entry.encrypted) return null;
  return decryptSecret(entry.encrypted);
}

/** Reads and decrypts several provider keys for one store in a single Firestore request. */
export async function getBusinessProviderKeys(
  businessId: string,
  providerIds: string[]
): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const providerId of providerIds) out[providerId] = null;
  if (providerIds.length === 0) return out;
  const docs = await getServerDocs<StoredBusinessSecretDoc>(
    providerIds.map((providerId) => ({
      collection: BUSINESS_SECRETS_COLLECTION,
      docId: secretDocId(businessId, providerId),
    }))
  ).catch(() => []);
  for (let i = 0; i < providerIds.length; i += 1) {
    const entry = docs[i];
    if (!entry || entry.businessId !== businessId || !entry.encrypted) continue;
    try {
      out[providerIds[i]] = await decryptSecret(entry.encrypted);
    } catch {
      out[providerIds[i]] = null;
    }
  }
  return out;
}

export async function removeBusinessProviderKey(
  businessId: string,
  providerId: string
): Promise<void> {
  await deleteServerDoc(BUSINESS_SECRETS_COLLECTION, secretDocId(businessId, providerId));
}

export async function hasBusinessProviderKey(
  businessId: string,
  providerId: string
): Promise<{ hasKey: boolean; masked?: string }> {
  const entry = await getServerDoc<StoredBusinessSecretDoc>(
    BUSINESS_SECRETS_COLLECTION,
    secretDocId(businessId, providerId)
  );
  if (!entry || entry.businessId !== businessId || !entry.encrypted) {
    return { hasKey: false };
  }
  return { hasKey: true, masked: entry.encrypted.masked };
}
