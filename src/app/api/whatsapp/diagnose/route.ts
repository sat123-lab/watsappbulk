import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { diagnoseMetaWhatsAppCredentials } from '@/lib/whatsapp/meta-diagnose'
import { getEnvWhatsAppCredentials } from '@/lib/whatsapp/env-credentials'

/**
 * GET /api/whatsapp/diagnose
 * Runs Graph probes that explain OAuthException 190 on POST /messages.
 * Never returns the raw access token.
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

    const env = getEnvWhatsAppCredentials()
    // Always read token from process.env on this request (requirement).
    const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN ?? '').trim()
    const phoneNumberId =
      (process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim() || env.phoneNumberId
    const wabaId =
      (process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '').trim() || env.wabaId

    if (!accessToken) {
      return NextResponse.json(
        {
          error:
            'WHATSAPP_ACCESS_TOKEN is empty. Set it in .env.local and restart the server.',
        },
        { status: 400 },
      )
    }
    if (!phoneNumberId) {
      return NextResponse.json(
        { error: 'WHATSAPP_PHONE_NUMBER_ID is empty.' },
        { status: 400 },
      )
    }

    const result = await diagnoseMetaWhatsAppCredentials({
      accessToken,
      phoneNumberId,
      wabaId,
    })

    console.info('[whatsapp/diagnose] findings', result.findings)
    console.info('[whatsapp/diagnose] recommendation', result.recommendation)

    return NextResponse.json(result)
  } catch (error) {
    console.error('[whatsapp/diagnose] failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
