import { maskApiKey } from '../shared/security';
import { deleteServerDoc, getServerDoc, setServerDoc } from './firestoreRest';
import { getEnvVar } from './runtimeEnv';

const MASTER_KEY_COLLECTION = '_serverVaultConfig';
const MASTER_KEY_DOC = 'masterKey';
const PROVIDER_KEYS_COLLECTION = '_serverProviderKeys';

export interface EncryptedSecret {
  iv: string;
  tag: string;
  ciphertext: string;
  masked: string;
}

const globalVaultHolder = globalThis as typeof globalThis & {
  __opCachedMasterKeyHex?: string;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function randomHex(byteCount = 32): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return bytesToHex(new Uint8Array(digest));
}

function toStrictArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

export async function hmacSha256Hex(secret: string, message: string | Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    toStrictArrayBuffer(encoder.encode(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const data = typeof message === 'string' ? encoder.encode(message) : message;
  const sig = await crypto.subtle.sign('HMAC', key, toStrictArrayBuffer(data));
  return bytesToHex(new Uint8Array(sig));
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i += 1) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

async function getMasterAesKey(): Promise<CryptoKey> {
  const envSecret = (getEnvVar('API_KEY_ENCRYPTION_SECRET') || '').trim();
  let keyBytes: Uint8Array;

  if (envSecret.length >= 16) {
    const hash = await crypto.subtle.digest('SHA-256', encoder.encode(envSecret));
    keyBytes = new Uint8Array(hash);
  } else if (globalVaultHolder.__opCachedMasterKeyHex) {
    keyBytes = hexToBytes(globalVaultHolder.__opCachedMasterKeyHex);
  } else {
    const stored = await getServerDoc<{ keyHex?: string }>(MASTER_KEY_COLLECTION, MASTER_KEY_DOC);
    if (stored?.keyHex && stored.keyHex.length === 64) {
      globalVaultHolder.__opCachedMasterKeyHex = stored.keyHex;
      keyBytes = hexToBytes(stored.keyHex);
    } else {
      const generatedHex = randomHex(32);
      globalVaultHolder.__opCachedMasterKeyHex = generatedHex;
      await setServerDoc(MASTER_KEY_COLLECTION, MASTER_KEY_DOC, {
        keyHex: generatedHex,
        createdAt: new Date().toISOString(),
      }).catch(() => {});
      keyBytes = hexToBytes(generatedHex);
    }
  }

  return crypto.subtle.importKey(
    'raw',
    toStrictArrayBuffer(keyBytes),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptSecret(plainText: string): Promise<EncryptedSecret> {
  const clean = plainText.trim();
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await getMasterAesKey();

  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    key,
    encoder.encode(clean)
  );
  const combined = new Uint8Array(encryptedBuf);
  const ciphertextBytes = combined.slice(0, combined.length - 16);
  const tagBytes = combined.slice(combined.length - 16);

  return {
    iv: bytesToHex(iv),
    tag: bytesToHex(tagBytes),
    ciphertext: bytesToHex(ciphertextBytes),
    masked: maskApiKey(clean),
  };
}

export async function decryptSecret(entry: EncryptedSecret): Promise<string> {
  const key = await getMasterAesKey();
  const iv = hexToBytes(entry.iv);
  const cipher = hexToBytes(entry.ciphertext);
  const tag = hexToBytes(entry.tag);

  const combined = new Uint8Array(cipher.length + tag.length);
  combined.set(cipher, 0);
  combined.set(tag, cipher.length);

  const decryptedBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toStrictArrayBuffer(iv), tagLength: 128 },
    key,
    toStrictArrayBuffer(combined)
  );
  return decoder.decode(decryptedBuf);
}

function providerKeyDocId(businessId: string, providerId: string): string {
  return `${businessId}__${providerId}`;
}

export async function saveBusinessProviderKey(
  businessId: string,
  providerId: string,
  plainKey: string
): Promise<{ masked: string }> {
  const encrypted = await encryptSecret(plainKey);
  await setServerDoc(PROVIDER_KEYS_COLLECTION, providerKeyDocId(businessId, providerId), {
    businessId,
    providerId,
    encrypted,
    updatedAt: new Date().toISOString(),
  });
  return { masked: encrypted.masked };
}

export async function getBusinessProviderKey(
  businessId: string,
  providerId: string
): Promise<string | null> {
  const doc = await getServerDoc<{ encrypted?: EncryptedSecret }>(
    PROVIDER_KEYS_COLLECTION,
    providerKeyDocId(businessId, providerId)
  );
  if (!doc?.encrypted) return null;
  try {
    return await decryptSecret(doc.encrypted);
  } catch {
    return null;
  }
}

export async function removeBusinessProviderKey(
  businessId: string,
  providerId: string
): Promise<void> {
  await deleteServerDoc(PROVIDER_KEYS_COLLECTION, providerKeyDocId(businessId, providerId));
}

export async function hasBusinessProviderKey(
  businessId: string,
  providerId: string
): Promise<{ hasKey: boolean; masked?: string }> {
  const doc = await getServerDoc<{ encrypted?: EncryptedSecret }>(
    PROVIDER_KEYS_COLLECTION,
    providerKeyDocId(businessId, providerId)
  );
  if (!doc?.encrypted) return { hasKey: false };
  return { hasKey: true, masked: doc.encrypted.masked };
}
