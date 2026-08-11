import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isWhatsAppReadyFromPublicRow } from '@/lib/whatsapp/whatsapp-status'
import { getWhatsAppConnectionReadiness } from '@/lib/whatsapp/embedded-signup'

async function resolveAccountId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('account_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (error || !data?.account_id) return null
  return data.account_id as string
}

/**
 * GET /api/whatsapp/config/form
 * Display-only bootstrap for Settings — never returns tokens, verify tokens,
 * Phone Number ID, or WABA ID to the browser.
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const accountId = await resolveAccountId(supabase, user.id)
    if (!accountId) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }

    const { data: config } = await supabase
      .from('whatsapp_config')
      .select(
        'id, phone_number_id, waba_id, status, connected_at, registered_at, subscribed_apps_at, last_registration_error, onboarding_mode, display_phone_number, coexistence_onboarded_at, meta_business_id, smb_contacts_sync_at, smb_history_sync_at',
      )
      .eq('account_id', accountId)
      .maybeSingle()

    const connected = isWhatsAppReadyFromPublicRow({
      phone_number_id: config?.phone_number_id ?? null,
      waba_id: config?.waba_id ?? null,
      status: config?.status ?? null,
    })

    const readiness = getWhatsAppConnectionReadiness({
      whatsappConnected: connected,
    })

    return NextResponse.json({
      connected,
      status: config?.status ?? 'disconnected',
      connected_at: config?.connected_at ?? null,
      display_phone_number: config?.display_phone_number ?? null,
      onboarding_mode: config?.onboarding_mode ?? null,
      coexistence_onboarded_at: config?.coexistence_onboarded_at ?? null,
      registered_at: config?.registered_at ?? null,
      subscribed_apps_at: config?.subscribed_apps_at ?? null,
      last_registration_error: config?.last_registration_error ?? null,
      has_config_row: Boolean(config),
      smb_contacts_sync_at: config?.smb_contacts_sync_at ?? null,
      smb_history_sync_at: config?.smb_history_sync_at ?? null,
      readiness,
    })
  } catch (error) {
    console.error('Error in WhatsApp config form GET:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
