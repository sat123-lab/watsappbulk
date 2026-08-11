import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import { encrypt, ensureEncryptionKey } from '@/lib/whatsapp/encryption'
import {
  exchangeEmbeddedSignupCode,
  getEmbeddedSignupEnvConfig,
  isCoexistenceFinish,
  redactSecrets,
} from '@/lib/whatsapp/embedded-signup'
import {
  getPhoneCoexistenceStatus,
  initiateSmbAppData,
  listWabaPhoneNumbers,
  subscribeWabaToApp,
  verifyPhoneNumber,
} from '@/lib/whatsapp/meta-api'
import { getEnvWhatsAppCredentials } from '@/lib/whatsapp/env-credentials'
import { isPendingPhoneNumberId } from '@/lib/whatsapp/whatsapp-status'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _adminClient
}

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
 * POST /api/whatsapp/embedded-signup/complete
 *
 * Completes Meta Embedded Signup / WhatsApp Business App Coexistence:
 * 1. Exchange code for business token (server-only)
 * 2. Resolve phone_number_id + waba_id
 * 3. Subscribe WABA to this app
 * 4. Skip /register for coexistence (number already on Business app)
 * 5. Encrypt + store credentials, mark connected
 * 6. Initiate SMB contacts + history sync within Meta's 24h window
 */
export async function POST(request: Request) {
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

    const envCfg = getEmbeddedSignupEnvConfig()
    if (!envCfg.configured) {
      return NextResponse.json(
        {
          error:
            'This CRM instance is not fully configured for Meta. Contact your administrator.',
        },
        { status: 503 },
      )
    }

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    const code = typeof body.code === 'string' ? body.code.trim() : ''
    let phoneNumberId =
      typeof body.phone_number_id === 'string' ? body.phone_number_id.trim() : ''
    let wabaId = typeof body.waba_id === 'string' ? body.waba_id.trim() : ''
    const businessId =
      typeof body.business_id === 'string' ? body.business_id.trim() : ''
    const finishEvent =
      typeof body.event === 'string' ? body.event.trim() : ''

    if (!code) {
      return NextResponse.json(
        {
          error:
            'Meta did not return an authorization code. Close the dialog and try Connect WhatsApp with Meta again.',
        },
        { status: 400 },
      )
    }
    if (!wabaId) {
      return NextResponse.json(
        {
          error:
            'Meta did not return a WhatsApp Business account from onboarding. Select your existing WhatsApp Business account in the Meta flow and try again. Do not delete your WhatsApp Business mobile app.',
        },
        { status: 400 },
      )
    }

    // Prefer explicit coexistence finish event / client flags.
    const coexistence =
      isCoexistenceFinish(finishEvent) ||
      body.coexistence === true ||
      body.feature_type === 'whatsapp_business_app_onboarding'

    const onboardingMode = coexistence ? 'coexistence' : 'embedded_signup'

    let accessToken: string
    try {
      const exchanged = await exchangeEmbeddedSignupCode({
        code,
        appId: envCfg.appId,
        appSecret: envCfg.appSecret,
      })
      accessToken = exchanged.accessToken
    } catch (err) {
      const message = redactSecrets(
        err instanceof Error ? err.message : 'Token exchange failed',
      )
      return NextResponse.json({ error: message }, { status: 400 })
    }

    // Resolve phone number ID if session only returned waba_id (coexistence).
    let displayPhone = ''
    if (!phoneNumberId || isPendingPhoneNumberId(phoneNumberId)) {
      try {
        const phones = await listWabaPhoneNumbers({
          wabaId,
          accessToken,
        })
        const preferred =
          phones.find((p) => p.is_on_biz_app) ||
          phones.find((p) => p.platform_type === 'CLOUD_API') ||
          phones[0]
        if (preferred?.id) {
          phoneNumberId = preferred.id
          displayPhone = preferred.display_phone_number ?? ''
        }
      } catch (err) {
        console.warn(
          '[embedded-signup] listWabaPhoneNumbers failed:',
          err instanceof Error ? err.message : err,
        )
      }
    }

    if (!phoneNumberId || isPendingPhoneNumberId(phoneNumberId)) {
      return NextResponse.json(
        {
          error:
            'Meta did not identify a WhatsApp Business phone number. In the Meta flow, choose your existing Business app number and finish authorization. Do not delete your WhatsApp Business mobile account.',
        },
        { status: 400 },
      )
    }

    // Ownership: phone_number_id must be unique across accounts.
    {
      const { data: claimed, error: claimedError } = await supabaseAdmin()
        .from('whatsapp_config')
        .select('account_id')
        .eq('phone_number_id', phoneNumberId)
        .neq('account_id', accountId)
        .maybeSingle()

      if (claimedError) {
        console.error('[embedded-signup] phone ownership check failed', claimedError)
        return NextResponse.json(
          { error: 'Failed to validate configuration' },
          { status: 500 },
        )
      }
      if (claimed) {
        return NextResponse.json(
          {
            error:
              'This WhatsApp phone number is already linked to another account on this instance.',
          },
          { status: 409 },
        )
      }
    }

    let subscribedAppsAt: string | null = null
    let subscriptionError: string | null = null
    try {
      await subscribeWabaToApp({ wabaId, accessToken })
      subscribedAppsAt = new Date().toISOString()
    } catch (err) {
      subscriptionError = redactSecrets(
        err instanceof Error ? err.message : String(err),
      )
      console.warn('[embedded-signup] subscribed_apps failed:', subscriptionError)
    }

    // Coexistence: NEVER call /register — number is already on Business app.
    // Standard Embedded Signup (non-coexistence) also often registers during
    // the Meta UI; we still skip here and rely on subscribe + verify.

    let phoneInfo: Awaited<ReturnType<typeof verifyPhoneNumber>> | null = null
    let coexistenceStatus: Awaited<
      ReturnType<typeof getPhoneCoexistenceStatus>
    > | null = null
    let verifyError: string | null = null

    try {
      phoneInfo = await verifyPhoneNumber({ phoneNumberId, accessToken })
      displayPhone = phoneInfo.display_phone_number || displayPhone
    } catch (err) {
      verifyError = redactSecrets(
        err instanceof Error ? err.message : String(err),
      )
    }

    if (onboardingMode === 'coexistence') {
      try {
        coexistenceStatus = await getPhoneCoexistenceStatus({
          phoneNumberId,
          accessToken,
        })
        displayPhone =
          coexistenceStatus.display_phone_number || displayPhone
      } catch (err) {
        console.warn(
          '[embedded-signup] coexistence status probe failed:',
          err instanceof Error ? err.message : err,
        )
      }
    }

    const envCreds = getEnvWhatsAppCredentials()
    let encryptedAccessToken: string
    let encryptedVerifyToken: string | null = null
    try {
      ensureEncryptionKey()
      encryptedAccessToken = encrypt(accessToken)
      const verifyPlain =
        envCreds.verifyToken ||
        `wacrm_verify_${accountId.replace(/-/g, '').slice(0, 24)}`
      encryptedVerifyToken = encrypt(verifyPlain)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Encryption failed'
      return NextResponse.json({ error: message }, { status: 500 })
    }

    const now = new Date().toISOString()
    const connected = !verifyError
    const { data: existing } = await supabase
      .from('whatsapp_config')
      .select('id, verify_token')
      .eq('account_id', accountId)
      .maybeSingle()

    // Keep existing verify token if env not set and one already stored.
    if (!envCreds.verifyToken && existing?.verify_token) {
      encryptedVerifyToken = existing.verify_token
    }

    const baseRow = {
      phone_number_id: phoneNumberId,
      waba_id: wabaId,
      access_token: encryptedAccessToken,
      verify_token: encryptedVerifyToken,
      status: connected ? 'connected' : 'disconnected',
      connected_at: connected ? now : null,
      // Coexistence skips /register; mark registered_at when onboarded so
      // existing "Registered" UI still reflects webhook readiness.
      registered_at: onboardingMode === 'coexistence' ? now : null,
      subscribed_apps_at: subscribedAppsAt,
      last_registration_error: verifyError || subscriptionError,
      meta_business_id: businessId || null,
      display_phone_number: displayPhone || null,
      onboarding_mode: onboardingMode,
      coexistence_onboarded_at: onboardingMode === 'coexistence' ? now : null,
      updated_at: now,
      user_id: user.id,
      account_id: accountId,
    }

    if (existing) {
      const { error: updateError } = await supabase
        .from('whatsapp_config')
        .update(baseRow)
        .eq('account_id', accountId)
      if (updateError) {
        console.error('[embedded-signup] update failed', updateError)
        return NextResponse.json(
          { error: 'Failed to save WhatsApp configuration' },
          { status: 500 },
        )
      }
    } else {
      const { error: insertError } = await supabase
        .from('whatsapp_config')
        .insert(baseRow)
      if (insertError) {
        console.error('[embedded-signup] insert failed', insertError)
        return NextResponse.json(
          { error: 'Failed to save WhatsApp configuration' },
          { status: 500 },
        )
      }
    }

    // SMB sync — required within 24h for coexistence.
    let smbContactsRequestId: string | null = null
    let smbHistoryRequestId: string | null = null
    let smbContactsSyncAt: string | null = null
    let smbHistorySyncAt: string | null = null
    const smbErrors: string[] = []

    if (onboardingMode === 'coexistence' && connected) {
      try {
        const contacts = await initiateSmbAppData({
          phoneNumberId,
          accessToken,
          syncType: 'smb_app_state_sync',
        })
        smbContactsRequestId = contacts.request_id
        smbContactsSyncAt = new Date().toISOString()
      } catch (err) {
        smbErrors.push(
          redactSecrets(
            `Contacts sync: ${err instanceof Error ? err.message : String(err)}`,
          ),
        )
      }
      try {
        const history = await initiateSmbAppData({
          phoneNumberId,
          accessToken,
          syncType: 'history',
        })
        smbHistoryRequestId = history.request_id
        smbHistorySyncAt = new Date().toISOString()
      } catch (err) {
        smbErrors.push(
          redactSecrets(
            `History sync: ${err instanceof Error ? err.message : String(err)}`,
          ),
        )
      }

      if (smbContactsSyncAt || smbHistorySyncAt) {
        await supabase
          .from('whatsapp_config')
          .update({
            smb_contacts_sync_at: smbContactsSyncAt,
            smb_history_sync_at: smbHistorySyncAt,
            smb_contacts_request_id: smbContactsRequestId,
            smb_history_request_id: smbHistoryRequestId,
            updated_at: new Date().toISOString(),
          })
          .eq('account_id', accountId)
      }
    }

    return NextResponse.json({
      connected,
      onboarding_mode: onboardingMode,
      display_phone_number: displayPhone || null,
      coexistence: {
        is_on_biz_app: coexistenceStatus?.is_on_biz_app ?? null,
        platform_type: coexistenceStatus?.platform_type ?? null,
        smb_started: Boolean(smbContactsSyncAt || smbHistorySyncAt),
        smb_errors: smbErrors,
      },
      message: connected
        ? displayPhone
          ? `WhatsApp Connected · ${displayPhone}. Keep the WhatsApp Business app open while contacts and history sync.`
          : 'WhatsApp Connected. Keep the WhatsApp Business app open while contacts and history sync.'
        : verifyError
          ? redactSecrets(verifyError)
          : 'Meta authorization was saved but verification did not succeed. Tap Verify connection.',
      needs_test: !connected,
    })
  } catch (error) {
    console.error('[embedded-signup/complete]', error)
    return NextResponse.json(
      {
        error: redactSecrets(
          error instanceof Error ? error.message : 'Internal server error',
        ),
      },
      { status: 500 },
    )
  }
}
