import crypto from 'crypto'

/**
 * WhatsApp token encryption (server-only).
 *
 * Do not import this module from Client Components — it uses Node crypto
 * and may persist ENCRYPTION_KEY via fs.
 *
 * Format — GCM (current):
 *   `<iv-hex>:<ciphertext-hex>:<authTag-hex>`      (three colons)
 *
 * Format — CBC (legacy, decrypt-only):
 *   `<iv-hex>:<ciphertext-hex>`                    (one colon)
 */

const GCM_IV_LENGTH = 12
const CBC_IV_LENGTH = 16
const AUTH_TAG_LENGTH = 16
const KEY_BYTE_LENGTH = 32
const KEY_HEX_LENGTH = KEY_BYTE_LENGTH * 2

let cachedKeyBuffer: Buffer | null = null

export function isValidEncryptionKeyHex(key: string | undefined | null): boolean {
  if (!key) return false
  const trimmed = key.trim()
  return trimmed.length === KEY_HEX_LENGTH && /^[0-9a-fA-F]+$/.test(trimmed)
}

export function generateEncryptionKeyHex(): string {
  return crypto.randomBytes(KEY_BYTE_LENGTH).toString('hex')
}

/**
 * Update or append ENCRYPTION_KEY in .env.local (and .env if present).
 * Best-effort — failures are logged; in-memory process.env is still updated.
 * Uses dynamic require so this file can be analyzed without pulling `fs`
 * into client bundles if accidentally imported.
 */
export function persistEncryptionKey(keyHex: string): void {
  if (typeof window !== 'undefined') return

  // Dynamic requires keep Node builtins out of the client module graph.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('fs') as typeof import('fs')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require('path') as typeof import('path')

  const files = ['.env.local', '.env']
  for (const file of files) {
    const envPath = path.join(process.cwd(), file)
    try {
      let contents = ''
      if (fs.existsSync(envPath)) {
        contents = fs.readFileSync(envPath, 'utf8')
      } else if (file === '.env') {
        continue
      }

      if (/^ENCRYPTION_KEY=/m.test(contents)) {
        contents = contents.replace(
          /^ENCRYPTION_KEY=.*$/m,
          `ENCRYPTION_KEY=${keyHex}`,
        )
      } else {
        const sep = contents.length === 0 || contents.endsWith('\n') ? '' : '\n'
        contents = `${contents}${sep}ENCRYPTION_KEY=${keyHex}\n`
      }

      fs.writeFileSync(envPath, contents, 'utf8')
    } catch (err) {
      console.warn(
        `[encryption] Could not write ENCRYPTION_KEY to ${file}:`,
        err instanceof Error ? err.message : err,
      )
    }
  }
}

/**
 * Resolve a valid 32-byte AES key. If ENCRYPTION_KEY is missing or
 * invalid, generate one, set process.env, and persist to .env.local.
 */
export function ensureEncryptionKey(): Buffer {
  if (cachedKeyBuffer && cachedKeyBuffer.length === KEY_BYTE_LENGTH) {
    return cachedKeyBuffer
  }

  let keyHex = (process.env.ENCRYPTION_KEY ?? '').trim()

  if (!isValidEncryptionKeyHex(keyHex)) {
    keyHex = generateEncryptionKeyHex()
    process.env.ENCRYPTION_KEY = keyHex
    persistEncryptionKey(keyHex)
    console.warn(
      '[encryption] ENCRYPTION_KEY was missing or invalid (need 64 hex chars). Generated a new key and saved it to .env.local.',
    )
  } else {
    process.env.ENCRYPTION_KEY = keyHex
  }

  const buf = Buffer.from(keyHex, 'hex')
  if (buf.length !== KEY_BYTE_LENGTH) {
    cachedKeyBuffer = null
    throw new Error(
      `ENCRYPTION_KEY decoded to ${buf.length} bytes; expected ${KEY_BYTE_LENGTH}. Set a valid 64-character hex string.`,
    )
  }

  cachedKeyBuffer = buf
  return buf
}

/** Test helper — clear cached key between cases. */
export function resetEncryptionKeyCache(): void {
  cachedKeyBuffer = null
}

function getKeyBuffer(): Buffer {
  try {
    return ensureEncryptionKey()
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    throw new Error(
      `Token encryption is unavailable: ${detail}. Set ENCRYPTION_KEY to a 64-character hex string (32 bytes) in .env.local.`,
    )
  }
}

export function encrypt(text: string): string {
  const key = getKeyBuffer()
  try {
    const iv = crypto.randomBytes(GCM_IV_LENGTH)
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    let encrypted = cipher.update(text, 'utf8', 'hex')
    encrypted += cipher.final('hex')
    const authTag = cipher.getAuthTag()
    return `${iv.toString('hex')}:${encrypted}:${authTag.toString('hex')}`
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    throw new Error(`AES-256-GCM encryption failed: ${detail}`)
  }
}

export function decrypt(encryptedText: string): string {
  const key = getKeyBuffer()
  const parts = encryptedText.split(':')

  if (parts.length === 3) {
    const [ivHex, ctHex, tagHex] = parts
    const iv = Buffer.from(ivHex, 'hex')
    if (iv.length !== GCM_IV_LENGTH) {
      throw new Error(
        `Encrypted token has unexpected GCM IV length ${iv.length}`,
      )
    }
    const authTag = Buffer.from(tagHex, 'hex')
    if (authTag.length !== AUTH_TAG_LENGTH) {
      throw new Error(
        `Encrypted token has unexpected GCM auth-tag length ${authTag.length}`,
      )
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(authTag)
    let decrypted = decipher.update(ctHex, 'hex', 'utf8')
    decrypted += decipher.final('utf8')
    return decrypted
  }

  if (parts.length === 2) {
    const [ivHex, ctHex] = parts
    const iv = Buffer.from(ivHex, 'hex')
    if (iv.length !== CBC_IV_LENGTH) {
      throw new Error(
        `Encrypted token has unexpected CBC IV length ${iv.length}`,
      )
    }
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv)
    let decrypted = decipher.update(ctHex, 'hex', 'utf8')
    decrypted += decipher.final('utf8')
    return decrypted
  }

  throw new Error(
    `Encrypted token has unrecognised format (expected 1 or 2 colons, got ${
      parts.length - 1
    })`,
  )
}

export function isLegacyFormat(encryptedText: string): boolean {
  return encryptedText.split(':').length === 2
}
