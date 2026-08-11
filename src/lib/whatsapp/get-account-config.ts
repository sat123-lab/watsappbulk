import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { resolveAccessToken } from '@/lib/whatsapp/env-credentials'
import { isPendingPhoneNumberId } from '@/lib/whatsapp/whatsapp-status'

export {
  displayPhoneNumberId,
  isPendingPhoneNumberId,
  isWhatsAppReadyFromPublicRow,
  pendingPhoneNumberId,
} from '@/lib/whatsapp/whatsapp-status'

export type WhatsAppConfigRow = {
  id: string
  account_id: string
  user_id: string
  phone_number_id: string
  waba_id: string | null
  access_token: string
  verify_token: string | null
  status: string | null
  connected_at: string | null
  registered_at: string | null
  subscribed_apps_at: string | null
  last_registration_error: string | null
}

export function isWhatsAppConfigComplete(row: {
  phone_number_id?: string | null
  waba_id?: string | null
  access_token?: string | null
}): boolean {
  const phone = row.phone_number_id?.trim() ?? ''
  const waba = row.waba_id?.trim() ?? ''
  const token = row.access_token?.trim() ?? ''
  if (!phone || isPendingPhoneNumberId(phone)) return false
  if (!waba) return false
  if (!token) return false
  return true
}

export function safeDecryptToken(encrypted: string | null | undefined): string | null {
  if (!encrypted?.trim()) return null
  try {
    const plain = decrypt(encrypted)
    return plain.trim() ? plain : null
  } catch {
    return null
  }
}

export type ResolvedWhatsAppConfig =
  | {
      ok: true
      config: WhatsAppConfigRow
      accessToken: string
      phoneNumberId: string
      wabaId: string
    }
  | {
      ok: false
      reason:
        | 'not_found'
        | 'incomplete'
        | 'not_connected'
        | 'token_missing'
        | 'token_corrupted'
      message: string
    }

export async function resolveAccountWhatsAppConfig(
  supabase: SupabaseClient,
  accountId: string,
): Promise<ResolvedWhatsAppConfig> {
  const { data, error } = await supabase
    .from('whatsapp_config')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle()

  if (error || !data) {
    return {
      ok: false,
      reason: 'not_found',
      message: 'WhatsApp not configured. Please set up your WhatsApp integration first.',
    }
  }

  const config = data as WhatsAppConfigRow

  if (!isWhatsAppConfigComplete(config)) {
    return {
      ok: false,
      reason: 'incomplete',
      message: 'WhatsApp credentials are incomplete. Finish setup in Settings and run Test API Connection.',
    }
  }

  // Soft-connect: live send/sync only after Test API Connection succeeds.
  if (config.status !== 'connected') {
    return {
      ok: false,
      reason: 'not_connected',
      message:
        'WhatsApp is not connected yet. Open Settings and run Test API Connection.',
    }
  }

  const accessToken = resolveAccessToken(safeDecryptToken(config.access_token))
  if (!accessToken) {
    return {
      ok: false,
      reason: config.access_token ? 'token_corrupted' : 'token_missing',
      message: config.access_token
        ? 'Stored access token cannot be decrypted. Reset and re-save in Settings.'
        : 'Access token is missing. Set WHATSAPP_ACCESS_TOKEN or add it in Settings.',
    }
  }

  return {
    ok: true,
    config,
    accessToken,
    phoneNumberId: config.phone_number_id,
    wabaId: config.waba_id!,
  }
}
