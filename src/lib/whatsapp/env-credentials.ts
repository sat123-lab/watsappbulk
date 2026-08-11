/**
 * Server-only WhatsApp credentials from environment.
 * Never import this module from client components.
 */

export function maskAccessToken(token: string): string {
  const t = token.trim()
  if (t.length <= 10) return '••••••••'
  return `${t.slice(0, 6)}…${t.slice(-4)}`
}

export function getEnvWhatsAppCredentials() {
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim()
  const wabaId = (process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '').trim()
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN ?? '').trim()
  const verifyToken = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? '').trim()

  return {
    phoneNumberId,
    wabaId,
    accessToken,
    verifyToken,
    hasAccessToken: Boolean(accessToken),
    maskedAccessToken: accessToken ? maskAccessToken(accessToken) : '',
  }
}

/** Prefer DB decrypted token; fall back to WHATSAPP_ACCESS_TOKEN env. */
export function resolveAccessToken(decryptedFromDb: string | null | undefined): string | null {
  const fromDb = decryptedFromDb?.trim()
  if (fromDb) return fromDb
  const fromEnv = (process.env.WHATSAPP_ACCESS_TOKEN ?? '').trim()
  return fromEnv || null
}
