import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { maskApiKey } from '../shared/security';

const VAULT_DIR = path.resolve(process.cwd(), '.orderpilot-vault');
const MASTER_KEY_FILE = path.resolve(VAULT_DIR, '.master.key');
let cachedDevMasterKey: Buffer | null = null;

function getMasterKey(): Buffer {
  const envSecret = process.env.API_KEY_ENCRYPTION_SECRET;
  if (envSecret && envSecret.trim().length >= 16) {
    return crypto.createHash('sha256').update(envSecret.trim()).digest();
  }
  if (cachedDevMasterKey) return cachedDevMasterKey;
  try {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
    if (fs.existsSync(MASTER_KEY_FILE)) {
      const hex = fs.readFileSync(MASTER_KEY_FILE, 'utf8').trim();
      if (hex.length === 64) {
        cachedDevMasterKey = Buffer.from(hex, 'hex');
        return cachedDevMasterKey;
      }
    }
    cachedDevMasterKey = crypto.randomBytes(32);
    fs.writeFileSync(MASTER_KEY_FILE, cachedDevMasterKey.toString('hex'), { mode: 0o600 });
    return cachedDevMasterKey;
  } catch {
    cachedDevMasterKey = crypto.randomBytes(32);
    return cachedDevMasterKey;
  }
}

export interface EncryptedSecret {
  iv: string;
  tag: string;
  ciphertext: string;
  masked: string;
}

// Isolated in-memory server vault keyed by `${businessId}:${providerId}`
const serverSecretStore = new Map<string, EncryptedSecret>();

export function encryptSecret(plainText: string): EncryptedSecret {
  const clean = plainText.trim();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getMasterKey(), iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ciphertext: encrypted.toString('hex'),
    masked: maskApiKey(clean),
  };
}

export function decryptSecret(entry: EncryptedSecret): string {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getMasterKey(),
    Buffer.from(entry.iv, 'hex')
  );
  decipher.setAuthTag(Buffer.from(entry.tag, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(entry.ciphertext, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function saveBusinessProviderKey(
  businessId: string,
  providerId: string,
  plainKey: string
): { masked: string } {
  const encrypted = encryptSecret(plainKey);
  serverSecretStore.set(`${businessId}:${providerId}`, encrypted);
  return { masked: encrypted.masked };
}

export function getBusinessProviderKey(
  businessId: string,
  providerId: string
): string | null {
  const entry = serverSecretStore.get(`${businessId}:${providerId}`);
  if (!entry) return null;
  return decryptSecret(entry);
}

export function removeBusinessProviderKey(
  businessId: string,
  providerId: string
): void {
  serverSecretStore.delete(`${businessId}:${providerId}`);
}

export function hasBusinessProviderKey(
  businessId: string,
  providerId: string
): { hasKey: boolean; masked?: string } {
  const entry = serverSecretStore.get(`${businessId}:${providerId}`);
  if (!entry) return { hasKey: false };
  return { hasKey: true, masked: entry.masked };
}
