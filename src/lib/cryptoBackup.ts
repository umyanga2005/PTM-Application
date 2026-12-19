import type { EncryptedBackupScheduleConfig } from '../types/workdesk';

const PBKDF2_ITERATIONS = 150000;

export interface EncryptedBackupEnvelope {
  format?: string;
  version?: string;
  algorithm: 'AES-256-GCM';
  kdf?: string;
  salt_b64: string;
  iv_b64: string;
  ciphertext: string;
  checksum: string;
  label?: string;
  record_count?: number;
  created_at?: string;
}

function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  if (!crypto?.subtle) {
    throw new Error('Web Crypto API is unavailable in this environment.');
  }
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  const saltCopy = new Uint8Array(salt);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltCopy.buffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptWorkspaceSnapshot(
  snapshot: unknown,
  passphrase: string
): Promise<{
  algorithm: 'AES-256-GCM';
  salt_b64: string;
  iv_b64: string;
  ciphertext: string;
  checksum: string;
}> {
  if (!passphrase || passphrase.trim().length < 6) {
    throw new Error('Backup passphrase must be at least 6 characters.');
  }

  const encoder = new TextEncoder();
  const plaintextBytes = encoder.encode(JSON.stringify(snapshot));
  const checksum = await sha256Hex(plaintextBytes);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);

  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv) },
    key,
    new Uint8Array(plaintextBytes)
  );

  return {
    algorithm: 'AES-256-GCM',
    salt_b64: bytesToB64(salt),
    iv_b64: bytesToB64(iv),
    ciphertext: bytesToB64(new Uint8Array(encryptedBuffer)),
    checksum,
  };
}

export async function decryptWorkspaceSnapshot<T = Record<string, unknown>>(
  envelope: EncryptedBackupEnvelope,
  passphrase: string
): Promise<T> {
  if (!passphrase || !passphrase.trim()) {
    throw new Error('Enter the backup passphrase to decrypt this restore point.');
  }
  if (!envelope.salt_b64 || !envelope.iv_b64 || !envelope.ciphertext) {
    throw new Error('Encrypted backup payload is incomplete or corrupted.');
  }

  const salt = b64ToBytes(envelope.salt_b64);
  const iv = b64ToBytes(envelope.iv_b64);
  const cipherBytes = b64ToBytes(envelope.ciphertext);
  const key = await deriveAesKey(passphrase, salt);

  let decryptedBuffer: ArrayBuffer;
  try {
    decryptedBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv) },
      key,
      new Uint8Array(cipherBytes)
    );
  } catch {
    throw new Error('Incorrect passphrase or corrupted encrypted backup data.');
  }

  const plainBytes = new Uint8Array(decryptedBuffer);
  if (envelope.checksum) {
    const computedChecksum = await sha256Hex(plainBytes);
    if (computedChecksum !== envelope.checksum) {
      throw new Error('Decrypted backup failed SHA-256 integrity verification.');
    }
  }

  const json = new TextDecoder().decode(plainBytes);
  return JSON.parse(json) as T;
}

const DEFAULT_SCHEDULE_CONFIG: EncryptedBackupScheduleConfig = {
  cadence: 'off',
  localPassphrase: '',
  lastAutoBackupAt: null,
};

export function loadBackupScheduleConfig(uid: string | null): EncryptedBackupScheduleConfig {
  if (!uid || typeof window === 'undefined') return DEFAULT_SCHEDULE_CONFIG;
  try {
    const raw = window.localStorage.getItem(`dd_backup_config_v1_${uid}`);
    if (!raw) return DEFAULT_SCHEDULE_CONFIG;
    const parsed = JSON.parse(raw) as Partial<EncryptedBackupScheduleConfig>;
    const cadence =
      parsed.cadence === 'daily' || parsed.cadence === 'weekly' || parsed.cadence === 'off'
        ? parsed.cadence
        : 'off';
    return {
      cadence,
      localPassphrase: typeof parsed.localPassphrase === 'string' ? parsed.localPassphrase : '',
      lastAutoBackupAt:
        typeof parsed.lastAutoBackupAt === 'string' ? parsed.lastAutoBackupAt : null,
    };
  } catch {
    return DEFAULT_SCHEDULE_CONFIG;
  }
}

export function saveBackupScheduleConfig(
  uid: string | null,
  config: EncryptedBackupScheduleConfig
): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`dd_backup_config_v1_${uid}`, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}
