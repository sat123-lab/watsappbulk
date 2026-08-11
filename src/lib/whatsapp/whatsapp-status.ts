/**
 * Client-safe WhatsApp readiness helpers.
 * Keep this module free of Node-only imports (fs, crypto encryption, etc.).
 */

/** Placeholder phone_number_id for draft/incomplete configs (UNIQUE per account). */
export function pendingPhoneNumberId(accountId: string): string {
  return `pending:${accountId}`
}

export function isPendingPhoneNumberId(phoneNumberId: string | null | undefined): boolean {
  return Boolean(phoneNumberId?.startsWith('pending:'))
}

/** Strip placeholder for UI display. */
export function displayPhoneNumberId(phoneNumberId: string | null | undefined): string {
  if (!phoneNumberId || isPendingPhoneNumberId(phoneNumberId)) return ''
  return phoneNumberId
}

/** Client-safe: connected only when DB says connected and fields are complete. */
export function isWhatsAppReadyFromPublicRow(row: {
  phone_number_id?: string | null
  waba_id?: string | null
  status?: string | null
} | null): boolean {
  if (!row) return false
  if (row.status !== 'connected') return false
  const phone = displayPhoneNumberId(row.phone_number_id)
  const waba = row.waba_id?.trim() ?? ''
  return Boolean(phone && waba)
}
