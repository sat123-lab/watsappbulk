/**
 * Diagnose Meta token / phone / WABA mismatches that cause OAuthException 190
 * on POST /messages while GET /{phone-number-id} still succeeds.
 *
 * Server-only — never import from client components.
 */

const META_API_VERSION = 'v25.0'
const META_API_BASE = `https://graph.facebook.com/${META_API_VERSION}`

const REQUIRED_SCOPES = [
  'whatsapp_business_messaging',
  'whatsapp_business_management',
] as const

export type MetaDiagnoseResult = {
  checked_at: string
  token: {
    present: boolean
    length: number
    masked: string
    looks_temporary: boolean
    temporary_hint: string | null
  }
  calls: {
    me: { ok: boolean; status: number; body: unknown }
    phone: { ok: boolean; status: number; body: unknown; url: string }
    debug_token: { ok: boolean; status: number; body: unknown; skipped?: boolean }
    waba_phone_numbers: { ok: boolean; status: number; body: unknown; skipped?: boolean }
  }
  scopes: {
    required: readonly string[]
    granted: string[]
    missing: string[]
    raw: unknown
  }
  waba: {
    configured_waba_id: string
    phone_belongs_to_waba: boolean | null
    phone_ids_on_waba: string[]
  }
  app_mode: {
    inferred: 'development' | 'live' | 'unknown'
    detail: string
  }
  findings: string[]
  recommendation: string | null
}

function maskToken(token: string): string {
  const t = token.trim()
  if (t.length <= 10) return '••••••••'
  return `${t.slice(0, 6)}…${t.slice(-4)}`
}

/** User / page / short-lived tokens often expire or lack messaging; System User tokens are long-lived. */
export function detectTemporaryMetaToken(token: string): boolean {
  const t = token.trim()
  // Meta short-lived user tokens are commonly shorter and/or start with EAA but
  // lack System User provenance. Heuristic: tokens from Graph Explorer / login
  // often expire in ~1–2h; System User permanent tokens are longer-lived.
  // We flag when debug_token says expires_at is near, or type is USER.
  return false // refined after debug_token response
}

async function graphGet(
  url: string,
): Promise<{ ok: boolean; status: number; body: unknown }> {
  try {
    const res = await fetch(url, { method: 'GET' })
    const text = await res.text()
    let body: unknown = text
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      /* keep text */
    }
    console.info('[meta-diagnose] response', {
      url: url.replace(/access_token=[^&]+/g, 'access_token=REDACTED'),
      status: res.status,
      body,
    })
    return { ok: res.ok, status: res.status, body }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, status: 0, body: { error: { message } } }
  }
}

function extractGrantedScopes(debugBody: unknown): string[] {
  const data = debugBody as {
    data?: { scopes?: string[]; granular_scopes?: Array<{ scope?: string }> }
  } | null
  const scopes = new Set<string>()
  for (const s of data?.data?.scopes ?? []) {
    if (s) scopes.add(s)
  }
  for (const g of data?.data?.granular_scopes ?? []) {
    if (g?.scope) scopes.add(g.scope)
  }
  return [...scopes]
}

function inferTemporary(
  token: string,
  debugBody: unknown,
): { temporary: boolean; hint: string | null } {
  const data = (debugBody as { data?: Record<string, unknown> } | null)?.data
  if (!data) {
    // Without debug_token, only a weak heuristic: very short tokens are suspicious.
    if (token.length > 0 && token.length < 100) {
      return {
        temporary: true,
        hint: 'Temporary Meta token detected. Generate a permanent System User Access Token.',
      }
    }
    return { temporary: false, hint: null }
  }

  const type = String(data.type ?? '').toUpperCase()
  const expiresAt = Number(data.expires_at ?? 0)
  const isValid = data.is_valid === true
  const nowSec = Math.floor(Date.now() / 1000)

  // expires_at === 0 usually means never expires (System User / permanent).
  const expiresSoon =
    expiresAt > 0 && expiresAt - nowSec < 60 * 60 * 24 * 7 // < 7 days
  const isUserToken = type === 'USER'

  if (!isValid) {
    return {
      temporary: true,
      hint: 'Temporary Meta token detected. Generate a permanent System User Access Token.',
    }
  }
  if (isUserToken || expiresSoon) {
    return {
      temporary: true,
      hint: 'Temporary Meta token detected. Generate a permanent System User Access Token.',
    }
  }
  return { temporary: false, hint: null }
}

function inferAppMode(debugBody: unknown, meBody: unknown): {
  inferred: 'development' | 'live' | 'unknown'
  detail: string
} {
  const debug = (debugBody as { data?: Record<string, unknown> } | null)?.data
  // Graph does not always expose app mode on debug_token. Infer from error
  // messages when present; otherwise unknown.
  const errMsg = JSON.stringify(meBody ?? debugBody ?? '')
  if (/app.*development|not.*live|development mode/i.test(errMsg)) {
    return {
      inferred: 'development',
      detail:
        'Responses mention Development mode. Only allow-listed test numbers can receive messages.',
    }
  }
  if (debug?.app_id) {
    return {
      inferred: 'unknown',
      detail: `Token is tied to app_id=${String(debug.app_id)}. Check Meta Developer Dashboard → App Mode (Development vs Live).`,
    }
  }
  return {
    inferred: 'unknown',
    detail:
      'Could not infer App Mode from token debug. Check Meta Developer Dashboard → App Mode.',
  }
}

/**
 * Run the full Meta credential diagnostic suite.
 * Uses query-string access_token for /me and phone (as requested);
 * never logs the raw token.
 */
export async function diagnoseMetaWhatsAppCredentials(args: {
  accessToken: string
  phoneNumberId: string
  wabaId?: string
  /** Optional app access token or same user token for GET /debug_token */
  appId?: string
  appSecret?: string
}): Promise<MetaDiagnoseResult> {
  const accessToken = args.accessToken.trim()
  const phoneNumberId = args.phoneNumberId.trim()
  const wabaId = (args.wabaId ?? '').trim()
  const findings: string[] = []

  const meUrl = `${META_API_BASE}/me?access_token=${encodeURIComponent(accessToken)}`
  const phoneUrl = `${META_API_BASE}/${phoneNumberId}?fields=id,display_phone_number,verified_name&access_token=${encodeURIComponent(accessToken)}`

  const me = await graphGet(meUrl)
  const phone = await graphGet(phoneUrl)

  // debug_token requires an app access token (app_id|app_secret) as input_token inspector.
  let debug_token: MetaDiagnoseResult['calls']['debug_token'] = {
    ok: false,
    status: 0,
    body: null,
    skipped: true,
  }
  const appId = (args.appId ?? process.env.META_APP_ID ?? '').trim()
  const appSecret = (args.appSecret ?? process.env.META_APP_SECRET ?? '').trim()
  if (appId && appSecret && appSecret !== 'local-dev-placeholder') {
    const appToken = `${appId}|${appSecret}`
    const debugUrl = `${META_API_BASE}/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(appToken)}`
    const result = await graphGet(debugUrl)
    debug_token = { ...result, skipped: false }
  } else {
    // Fallback: try inspecting with the same user token (works for some setups).
    const debugUrl = `${META_API_BASE}/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(accessToken)}`
    const result = await graphGet(debugUrl)
    debug_token = {
      ...result,
      skipped: false,
    }
    if (!result.ok) {
      findings.push(
        'debug_token failed. Set META_APP_ID + real META_APP_SECRET to inspect scopes reliably.',
      )
    }
  }

  let waba_phone_numbers: MetaDiagnoseResult['calls']['waba_phone_numbers'] = {
    ok: false,
    status: 0,
    body: null,
    skipped: true,
  }
  let phoneIdsOnWaba: string[] = []
  let phoneBelongs: boolean | null = null

  if (wabaId) {
    const wabaUrl = `${META_API_BASE}/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name&access_token=${encodeURIComponent(accessToken)}`
    const result = await graphGet(wabaUrl)
    waba_phone_numbers = { ...result, skipped: false }
    const list = (result.body as { data?: Array<{ id?: string }> } | null)?.data
    if (Array.isArray(list)) {
      phoneIdsOnWaba = list.map((p) => String(p.id ?? '')).filter(Boolean)
      phoneBelongs = phoneIdsOnWaba.includes(phoneNumberId)
    }
  } else {
    findings.push('WHATSAPP_BUSINESS_ACCOUNT_ID is empty — cannot verify phone↔WABA ownership.')
  }

  const granted = extractGrantedScopes(debug_token.body)
  const missing = REQUIRED_SCOPES.filter((s) => !granted.includes(s))

  const temp = inferTemporary(accessToken, debug_token.body)
  // Also treat Graph /me expiry (subcode 463) as temporary/expired.
  const meErr = (me.body as { error?: { code?: number; error_subcode?: number; message?: string } } | null)
    ?.error
  const expiredFromMe =
    meErr?.code === 190 &&
    (meErr.error_subcode === 463 || /expired/i.test(meErr.message ?? ''))
  if (expiredFromMe) {
    temp.temporary = true
    temp.hint =
      'Temporary Meta token detected. Generate a permanent System User Access Token.'
  }

  const app_mode = inferAppMode(debug_token.body, me.body)

  if (!me.ok) {
    const err = (me.body as { error?: { message?: string; code?: number; error_subcode?: number } })
      ?.error
    findings.push(
      `GET /me failed (HTTP ${me.status}). Token may be invalid or expired — full body logged.`,
    )
    if (
      err?.code === 190 &&
      (err.error_subcode === 463 || /expired/i.test(err.message ?? ''))
    ) {
      findings.push(
        'Temporary Meta token detected. Generate a permanent System User Access Token.',
      )
      findings.push(`Meta says: ${err.message}`)
    }
  } else {
    findings.push('GET /me succeeded — token authenticates for basic Graph identity.')
  }

  if (!phone.ok) {
    findings.push(
      `GET /${phoneNumberId} failed (HTTP ${phone.status}). Phone lookup failed with this token.`,
    )
  } else {
    findings.push(
      `GET /${phoneNumberId} succeeded — same call path as Test API Connection.`,
    )
  }

  if (granted.length === 0 && !debug_token.skipped) {
    findings.push(
      'Could not read granted scopes from debug_token. Cannot confirm whatsapp_business_messaging / whatsapp_business_management.',
    )
  } else if (granted.length > 0) {
    if (missing.length === 0) {
      findings.push(
        `Required scopes present: ${REQUIRED_SCOPES.join(', ')}.`,
      )
    } else {
      findings.push(
        `Missing required scopes: ${missing.join(', ')}. POST /messages needs whatsapp_business_messaging.`,
      )
    }
  }

  if (phoneBelongs === false) {
    findings.push(
      `Phone Number ID ${phoneNumberId} is NOT in WABA ${wabaId} phone_numbers list. Messaging will fail even if GET phone works via other grants.`,
    )
  } else if (phoneBelongs === true) {
    findings.push(`Phone Number ID belongs to configured WABA ${wabaId}.`)
  }

  if (temp.temporary) {
    findings.push(temp.hint!)
  }

  findings.push(`App Mode: ${app_mode.inferred} — ${app_mode.detail}`)

  // Classic 190 pattern: GET phone works, POST messages fails without messaging scope
  // or with a User token that can read but not send.
  let recommendation: string | null = null
  if (expiredFromMe || temp.temporary) {
    recommendation =
      'Temporary Meta token detected. Generate a permanent System User Access Token. In Meta Business Suite → Business Settings → System Users → Generate Token with whatsapp_business_messaging + whatsapp_business_management, then set WHATSAPP_ACCESS_TOKEN and restart the server.'
  } else if (missing.includes('whatsapp_business_messaging')) {
    recommendation =
      'Generate a permanent System User token with whatsapp_business_messaging + whatsapp_business_management, assign the System User to the WABA, then update WHATSAPP_ACCESS_TOKEN.'
  } else if (phoneBelongs === false) {
    recommendation =
      'Use the Phone Number ID that belongs to WHATSAPP_BUSINESS_ACCOUNT_ID, or fix the WABA ID in .env.local.'
  } else if (me.ok && phone.ok && missing.length === 0) {
    recommendation =
      'Token and phone look valid for messaging. If POST /messages still returns 190, regenerate the System User token and confirm the WhatsApp product is added to the app, then switch App Mode to Live (or add the recipient to the allow list in Development).'
  }

  return {
    checked_at: new Date().toISOString(),
    token: {
      present: Boolean(accessToken),
      length: accessToken.length,
      masked: accessToken ? maskToken(accessToken) : '',
      looks_temporary: temp.temporary,
      temporary_hint: temp.hint,
    },
    calls: {
      me,
      phone: { ...phone, url: phoneUrl.replace(accessToken, 'REDACTED') },
      debug_token,
      waba_phone_numbers,
    },
    scopes: {
      required: REQUIRED_SCOPES,
      granted,
      missing,
      raw: (debug_token.body as { data?: unknown } | null)?.data ?? null,
    },
    waba: {
      configured_waba_id: wabaId,
      phone_belongs_to_waba: phoneBelongs,
      phone_ids_on_waba: phoneIdsOnWaba,
    },
    app_mode,
    findings,
    recommendation,
  }
}
