// Primitive crittografiche reali (Ed25519 + SHA-256) usate dal backend simulato.
// @noble funziona anche dove crypto.subtle non esiste (pagina servita in http
// da un IP di rete locale durante la demo).
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";

export const GENESIS_HASH = "0".repeat(64);

export function sha256Hex(text: string): string {
  return bytesToHex(sha256(utf8ToBytes(text)));
}

export function randomId(prefix: string, bytes = 6): string {
  return `${prefix}_${bytesToHex(randomBytes(bytes))}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

export interface SigningKey {
  keyId: string;
  secretKey: Uint8Array;
  publicKey: Uint8Array;
}

/**
 * Chiave effimera generata in memoria a ogni caricamento della pagina:
 * nessuna chiave privata è scritta nel codice o salvata altrove.
 */
export function generateSigningKey(): SigningKey {
  const secretKey = ed25519.utils.randomSecretKey();
  const publicKey = ed25519.getPublicKey(secretKey);
  const fingerprint = bytesToHex(sha256(publicKey)).slice(0, 8);
  return { keyId: `intentlock-demo-${fingerprint}`, secretKey, publicKey };
}

export function signText(text: string, key: SigningKey): string {
  return bytesToBase64(ed25519.sign(utf8ToBytes(text), key.secretKey));
}

export function verifyText(
  text: string,
  signatureBase64: string,
  publicKey: Uint8Array,
): boolean {
  const signature = base64ToBytes(signatureBase64);
  if (!signature || signature.length !== 64) return false;
  try {
    return ed25519.verify(signature, utf8ToBytes(text), publicKey);
  } catch {
    return false;
  }
}
