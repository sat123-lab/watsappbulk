import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import {
  registerPhoneNumber,
  subscribeWabaToApp,
  verifyPhoneNumber,
} from '@/lib/whatsapp/meta-api'
import { encrypt, ensureEncryptionKey } from '@/lib/whatsapp/encryption'
import {
  displayPhoneNumberId,
  isPendingPhoneNumberId,
  safeDecryptToken,
} from '@/lib/whatsapp/get-account-config'
import {
  getEnvWhatsAppCredentials,
  resolveAccessToken,
} from '@/lib/whatsapp/env-credentials'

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

/**
 * GET /api/whatsapp/config — Test API Connection (backend-only Meta call).
 * Uses Graph API v25.0 via verifyPhoneNumber. Never returns the access token.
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
        {
          connected: false,
          reason: 'no_account',
          message: 'Your profile is not linked to an account.',
        },
        { status: 200 },
      )
    }

    const env = getEnvWhatsAppCredentials()

    const { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle()

    if (configError) {
      console.error('Error fetching whatsapp_config:', configError)
      return NextResponse.json(
        { connected: false, reason: 'db_error', message: 'Failed to fetch configuration' },
        { status: 200 },
      )
    }

    const phoneNumberId =
      displayPhoneNumberId(config?.phone_number_id) ||
      (!config ? env.phoneNumberId : '')
    const wabaId =
      ((config?.waba_id as string | null) ?? '').trim() ||
      (!config ? env.wabaId : '')
    const accessToken = resolveAccessToken(
      config?.access_token ? safeDecryptToken(config.access_token) : null,
    )

    if (!phoneNumberId || !wabaId) {
      return NextResponse.json(
        {
          connected: false,
          reason: 'incomplete',
          message:
            'WhatsApp is not connected yet. Use Connect WhatsApp with Meta.',
        },
        { status: 200 },
      )
    }

    if (!accessToken) {
      return NextResponse.json(
        {
          connected: false,
          reason: 'token_missing',
          message:
            'WhatsApp authorization is missing. Use Connect WhatsApp with Meta to authorize again.',
        },
        { status: 200 },
      )
    }

    try {
      const phoneInfo = await verifyPhoneNumber({
        phoneNumberId,
        accessToken,
      })

      const now = new Date().toISOString()
      const connectedFields = {
        phone_number_id: phoneNumberId,
        waba_id: wabaId,
        status: 'connected' as const,
        connected_at: now,
        updated_at: now,
        display_phone_number: phoneInfo.display_phone_number ?? null,
      }

      const admin = supabaseAdmin()
      if (config) {
        const { error: updateError } = await admin
          .from('whatsapp_config')
          .update(connectedFields)
          .eq('account_id', accountId)

        if (updateError) {
          console.error('[whatsapp/config GET] Failed to persist connected status:', updateError)
          return NextResponse.json(
            {
              connected: false,
              reason: 'db_error',
              message:
                'Meta verification succeeded but saving Connected status failed. Try again.',
              phone_number_id: phoneNumberId,
              waba_id: wabaId,
            },
            { status: 200 },
          )
        }
      } else {
        // No row yet — insert so reload / form bootstrap can show Connected.
        let encryptedAccessToken: string
        let encryptedVerifyToken: string | null = null
        try {
          ensureEncryptionKey()
          encryptedAccessToken = encrypt(accessToken)
          if (env.verifyToken) {
            encryptedVerifyToken = encrypt(env.verifyToken)
          }
        } catch (encErr) {
          const message =
            encErr instanceof Error ? encErr.message : 'Failed to encrypt token'
          return NextResponse.json(
            {
              connected: false,
              reason: 'db_error',
              message: `Meta verification succeeded but could not save credentials: ${message}`,
            },
            { status: 200 },
          )
        }

        const { error: insertError } = await admin.from('whatsapp_config').insert({
          account_id: accountId,
          user_id: user.id,
          access_token: encryptedAccessToken,
          verify_token: encryptedVerifyToken,
          ...connectedFields,
        })

        if (insertError) {
          console.error('[whatsapp/config GET] Failed to insert connected config:', insertError)
          return NextResponse.json(
            {
              connected: false,
              reason: 'db_error',
              message:
                'Meta verification succeeded but saving Connected status failed. Try Save Configuration first.',
              phone_number_id: phoneNumberId,
              waba_id: wabaId,
            },
            { status: 200 },
          )
        }
      }

      return NextResponse.json({
        connected: true,
        message: 'WhatsApp Connected',
        display_phone_number: phoneInfo.display_phone_number,
        status: 'connected',
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown Meta API error'
      console.error('[whatsapp/config GET] Meta API verification failed:', message)

      if (config) {
        const { error: updateError } = await supabaseAdmin()
          .from('whatsapp_config')
          .update({
            status: 'disconnected',
            connected_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('account_id', accountId)

        if (updateError) {
          console.error(
            '[whatsapp/config GET] Failed to persist disconnected status:',
            updateError,
          )
        }
      }

      return NextResponse.json(
        {
          connected: false,
          reason: 'meta_api_error',
          message,
          phone_number_id: phoneNumberId,
          waba_id: wabaId,
        },
        { status: 200 },
      )
    }
  } catch (error) {
    console.error('Error in WhatsApp config GET:', error)
    return NextResponse.json(
      { connected: false, reason: 'unknown', message: 'Internal server error' },
      { status: 500 },
    )
  }
}

/**
 * POST /api/whatsapp/config — draft-friendly save (no Meta verify).
 * Status stays disconnected until Test API Connection succeeds.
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

    const body = await request.json()
    const {
      phone_number_id: rawPhone,
      waba_id: rawWaba,
      access_token: rawToken,
      verify_token: rawVerify,
      pin,
      keep_existing_token,
      use_env_token,
    } = body

    const env = getEnvWhatsAppCredentials()

    const phoneTrimmed =
      (typeof rawPhone === 'string' ? rawPhone.trim() : '') || env.phoneNumberId
    const wabaTrimmed =
      (typeof rawWaba === 'string' ? rawWaba.trim() : '') || env.wabaId
    const tokenTrimmed = typeof rawToken === 'string' ? rawToken.trim() : ''
    const verifyTrimmed =
      (typeof rawVerify === 'string' ? rawVerify.trim() : '') || env.verifyToken

    if (!phoneTrimmed || isPendingPhoneNumberId(phoneTrimmed)) {
      return NextResponse.json(
        { error: 'Phone Number ID is required' },
        { status: 400 },
      )
    }
    if (!wabaTrimmed) {
      return NextResponse.json(
        { error: 'WhatsApp Business Account ID is required' },
        { status: 400 },
      )
    }

    const { data: existing } = await supabase
      .from('whatsapp_config')
      .select(
        'id, registered_at, phone_number_id, access_token, verify_token, onboarding_mode, coexistence_onboarded_at',
      )
      .eq('account_id', accountId)
      .maybeSingle()

    const resolvedPhone = phoneTrimmed

    {
      const { data: claimed, error: claimedError } = await supabaseAdmin()
        .from('whatsapp_config')
        .select('account_id')
        .eq('phone_number_id', phoneTrimmed)
        .neq('account_id', accountId)
        .maybeSingle()

      if (claimedError) {
        console.error('Error checking phone_number_id ownership:', claimedError)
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

    // Resolve plaintext token without ever requiring it in the browser.
    const plaintextToken =
      tokenTrimmed ||
      (use_env_token || !tokenTrimmed ? env.accessToken : '') ||
      (keep_existing_token || existing?.access_token
        ? safeDecryptToken(existing?.access_token) ?? ''
        : '')

    if (!plaintextToken && !env.hasAccessToken && !existing?.access_token) {
      return NextResponse.json(
        {
          error:
            'Access token is required. Set WHATSAPP_ACCESS_TOKEN in .env.local or paste a token.',
        },
        { status: 400 },
      )
    }

    let encryptedAccessToken: string
    try {
      ensureEncryptionKey()
      if (plaintextToken) {
        encryptedAccessToken = encrypt(plaintextToken)
      } else if (existing?.access_token) {
        encryptedAccessToken = existing.access_token
      } else if (env.accessToken) {
        encryptedAccessToken = encrypt(env.accessToken)
      } else {
        return NextResponse.json(
          { error: 'Access token is required' },
          { status: 400 },
        )
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown encryption error'
      console.error('Encryption failed:', message)
      return NextResponse.json(
        {
          error: message.includes('ENCRYPTION_KEY') || message.includes('encryption') || message.includes('AES-256-GCM')
            ? message
            : `Failed to encrypt token: ${message}`,
        },
        { status: 500 },
      )
    }

    let encryptedVerifyToken: string | null = null
    if (verifyTrimmed) {
      try {
        encryptedVerifyToken = encrypt(verifyTrimmed)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown encryption error'
        return NextResponse.json({ error: `Failed to encrypt verify token: ${message}` }, { status: 500 })
      }
    } else if (existing?.verify_token) {
      encryptedVerifyToken = existing.verify_token
    }

    const accessForMeta =
      plaintextToken ||
      safeDecryptToken(encryptedAccessToken) ||
      env.accessToken ||
      null
    const phoneForMeta = displayPhoneNumberId(resolvedPhone)
    const draftComplete = Boolean(phoneTrimmed && wabaTrimmed && accessForMeta)

    let registeredAt: string | null = existing?.registered_at ?? null
    let subscribedAppsAt: string | null = null
    let registrationError: string | null = null

    // Coexistence numbers are already registered on the WhatsApp Business app —
    // Meta docs require skipping POST /{phone-number-id}/register.
    const skipRegister =
      existing?.onboarding_mode === 'coexistence' ||
      Boolean(existing?.coexistence_onboarded_at)

    if (draftComplete && accessForMeta && phoneForMeta && wabaTrimmed) {
      const sameNumber =
        existing?.phone_number_id === resolvedPhone && existing?.registered_at != null

      if (!skipRegister && !sameNumber) {
        try {
          await registerPhoneNumber({
            phoneNumberId: phoneForMeta,
            accessToken: accessForMeta,
            pin: typeof pin === 'string' && /^\d{6}$/.test(pin) ? pin : undefined,
          })
          registeredAt = new Date().toISOString()
          registrationError = null
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unknown Meta API error'
          console.warn('Phone number /register failed (non-fatal):', message)
          registeredAt = null
          registrationError = message
        }
      } else if (skipRegister) {
        // Preserve coexistence registered_at / onboarded semantics.
        registeredAt =
          existing?.registered_at ??
          existing?.coexistence_onboarded_at ??
          registeredAt
        registrationError = null
      }

      try {
        await subscribeWabaToApp({
          wabaId: wabaTrimmed,
          accessToken: accessForMeta,
        })
        subscribedAppsAt = new Date().toISOString()
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.warn('WABA subscribed_apps failed (non-fatal):', message)
      }
    }

    const baseRow = {
      phone_number_id: resolvedPhone,
      waba_id: wabaTrimmed,
      access_token: encryptedAccessToken,
      verify_token: encryptedVerifyToken,
      status: 'disconnected',
      connected_at: null,
      registered_at: registrationError ? null : registeredAt,
      subscribed_apps_at: subscribedAppsAt ?? null,
      last_registration_error: registrationError,
      // Preserve coexistence mode; mark fresh manual saves as manual.
      onboarding_mode:
        existing?.onboarding_mode === 'coexistence' ||
        existing?.onboarding_mode === 'embedded_signup'
          ? existing.onboarding_mode
          : 'manual',
      updated_at: new Date().toISOString(),
    }

    if (existing) {
      const { error: updateError } = await supabase
        .from('whatsapp_config')
        .update(baseRow)
        .eq('account_id', accountId)

      if (updateError) {
        console.error('Error updating whatsapp_config:', updateError)
        return NextResponse.json({ error: 'Failed to update configuration' }, { status: 500 })
      }
    } else {
      const { error: insertError } = await supabase
        .from('whatsapp_config')
        .insert({
          account_id: accountId,
          user_id: user.id,
          ...baseRow,
        })

      if (insertError) {
        console.error('Error inserting whatsapp_config:', insertError)
        return NextResponse.json({ error: 'Failed to save configuration' }, { status: 500 })
      }
    }

    return NextResponse.json({
      success: true,
      saved: true,
      registered: Boolean(registeredAt && !registrationError),
      connected: false,
      message:
        'Configuration saved securely. Click Test API Connection to verify with Meta.',
    })
  } catch (error) {
    console.error('Error in WhatsApp config POST:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE() {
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

    const { error: deleteError } = await supabase
      .from('whatsapp_config')
      .delete()
      .eq('account_id', accountId)

    if (deleteError) {
      console.error('Error deleting whatsapp_config:', deleteError)
      return NextResponse.json({ error: 'Failed to delete configuration' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error in WhatsApp config DELETE:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
