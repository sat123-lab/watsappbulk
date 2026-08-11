import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  COEXISTENCE_FEATURE_TYPE,
  EMBEDDED_SIGNUP_GRAPH_VERSION,
  EMBEDDED_SIGNUP_VERSION,
  getEmbeddedSignupEnvConfig,
  getWhatsAppConnectionReadiness,
} from '@/lib/whatsapp/embedded-signup'
import { isWhatsAppReadyFromPublicRow } from '@/lib/whatsapp/whatsapp-status'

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
 * GET /api/whatsapp/embedded-signup/config
 * Auth'd bootstrap for Facebook JS SDK + Connection requirements card.
 * Never returns App Secret, access tokens, or verify tokens.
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
    let displayPhone: string | null = null
    let whatsappConnected = false
    let onboardingMode: string | null = null
    let connectedAt: string | null = null
    let coexistenceOnboardedAt: string | null = null

    if (accountId) {
      const { data: config } = await supabase
        .from('whatsapp_config')
        .select(
          'phone_number_id, waba_id, status, display_phone_number, onboarding_mode, connected_at, coexistence_onboarded_at',
        )
        .eq('account_id', accountId)
        .maybeSingle()

      if (config) {
        whatsappConnected = isWhatsAppReadyFromPublicRow({
          phone_number_id: config.phone_number_id,
          waba_id: config.waba_id,
          status: config.status,
        })
        displayPhone = (config.display_phone_number as string | null) || null
        onboardingMode = (config.onboarding_mode as string | null) || null
        connectedAt = (config.connected_at as string | null) || null
        coexistenceOnboardedAt =
          (config.coexistence_onboarded_at as string | null) || null
      }
    }

    const readiness = getWhatsAppConnectionReadiness({ whatsappConnected })
    const env = getEmbeddedSignupEnvConfig()
    const canLaunch = readiness.can_launch_embedded_signup

    return NextResponse.json({
      configured: canLaunch,
      // Only expose public Meta identifiers when launch is possible.
      appId: canLaunch ? env.appId : null,
      configId: canLaunch ? env.configId : null,
      graphVersion: EMBEDDED_SIGNUP_GRAPH_VERSION,
      embeddedSignupVersion: EMBEDDED_SIGNUP_VERSION,
      featureType: COEXISTENCE_FEATURE_TYPE,
      readiness,
      display_phone_number: displayPhone,
      onboarding_mode: onboardingMode,
      connected_at: connectedAt,
      coexistence_onboarded_at: coexistenceOnboardedAt,
      // Operator-facing only — no secret names/values.
      operator_hint: canLaunch
        ? null
        : 'This CRM instance is not fully configured for Meta. Contact your administrator.',
    })
  } catch (error) {
    console.error('[embedded-signup/config]', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
