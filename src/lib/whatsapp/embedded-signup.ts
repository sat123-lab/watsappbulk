/**
 * Meta WhatsApp Embedded Signup / Business App Coexistence helpers.
 * Server-side code exchange only — never expose META_APP_SECRET to the browser.
 */

const META_API_VERSION = 'v25.0'
const META_API_BASE = `https://graph.facebook.com/${META_API_VERSION}`

export const EMBEDDED_SIGNUP_GRAPH_VERSION = META_API_VERSION

/** Session finish events from WA_EMBEDDED_SIGNUP message handlers. */
export const FINISH_EVENTS = new Set([
  'FINISH',
  'FINISH_ONLY_WABA',
  'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
])

export const COEXISTENCE_FINISH_EVENT =
  'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' as const

export const COEXISTENCE_FEATURE_TYPE =
  'whatsapp_business_app_onboarding' as const

/** Meta Embedded Signup v4 — extras must not include v2/v3 sessionInfoVersion. */
export const EMBEDDED_SIGNUP_VERSION = 'v4' as const

export type EmbeddedSignupFinishEvent =
  | 'FINISH'
  | 'FINISH_ONLY_WABA'
  | 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'
  | string

export interface EmbeddedSignupSessionData {
  phone_number_id?: string
  waba_id?: string
  business_id?: string
  waba_ids?: string[]
}

export function isCoexistenceFinish(event: string | undefined | null): boolean {
  return event === COEXISTENCE_FINISH_EVENT
}

export function getEmbeddedSignupEnvConfig(): {
  appId: string
  configId: string
  appSecret: string
  configured: boolean
  missing: string[]
} {
  const appId = (process.env.META_APP_ID ?? '').trim()
  const configId = (process.env.META_EMBEDDED_SIGNUP_CONFIG_ID ?? '').trim()
  const appSecret = (process.env.META_APP_SECRET ?? '').trim()
  const missing: string[] = []
  if (!appId) missing.push('META_APP_ID')
  if (!configId) missing.push('META_EMBEDDED_SIGNUP_CONFIG_ID')
  if (!appSecret) missing.push('META_APP_SECRET')
  return {
    appId,
    configId,
    appSecret,
    configured: missing.length === 0,
    missing,
  }
}

export type ReadinessFlag = 'ready' | 'missing'
export type WhatsAppConnectionFlag = 'connected' | 'not_connected'

/**
 * Operator/instance readiness for the Settings Connection requirements card.
 * Never includes secret values — only Ready / Missing style flags.
 */
export function getWhatsAppConnectionReadiness(args?: {
  whatsappConnected?: boolean
}): {
  meta_app: ReadinessFlag
  embedded_signup: ReadinessFlag
  webhook: ReadinessFlag
  whatsapp: WhatsAppConnectionFlag
  can_launch_embedded_signup: boolean
} {
  const appId = (process.env.META_APP_ID ?? '').trim()
  const appSecret = (process.env.META_APP_SECRET ?? '').trim()
  const configId = (process.env.META_EMBEDDED_SIGNUP_CONFIG_ID ?? '').trim()
  const verifyToken = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? '').trim()

  const meta_app: ReadinessFlag =
    appId && appSecret ? 'ready' : 'missing'
  const embedded_signup: ReadinessFlag =
    appId && configId ? 'ready' : 'missing'
  const webhook: ReadinessFlag =
    appSecret && verifyToken ? 'ready' : 'missing'

  return {
    meta_app,
    embedded_signup,
    webhook,
    whatsapp: args?.whatsappConnected ? 'connected' : 'not_connected',
    can_launch_embedded_signup:
      meta_app === 'ready' && embedded_signup === 'ready',
  }
}

export interface ExchangeEmbeddedSignupCodeResult {
  accessToken: string
  tokenType?: string
  expiresIn?: number
}

/**
 * Exchange the short-lived Embedded Signup code for a business token.
 * GET /oauth/access_token (server-only; uses App Secret).
 */
export async function exchangeEmbeddedSignupCode(args: {
  code: string
  appId: string
  appSecret: string
}): Promise<ExchangeEmbeddedSignupCodeResult> {
  const { code, appId, appSecret } = args
  const url = new URL(`${META_API_BASE}/oauth/access_token`)
  url.searchParams.set('client_id', appId)
  url.searchParams.set('client_secret', appSecret)
  url.searchParams.set('code', code)

  const response = await fetch(url.toString(), { method: 'GET' })
  const raw = await response.text()
  let body: {
    access_token?: string
    token_type?: string
    expires_in?: number
    error?: { message?: string; code?: number; type?: string }
  } = {}
  try {
    body = raw ? JSON.parse(raw) : {}
  } catch {
    body = {}
  }

  if (!response.ok || !body.access_token) {
    const message =
      body.error?.message ||
      `Token exchange failed (HTTP ${response.status})`
    // Never include App Secret or code in thrown errors.
    console.error('[embedded-signup] oauth/access_token failed', {
      httpStatus: response.status,
      errorType: body.error?.type ?? null,
      errorCode: body.error?.code ?? null,
      message,
    })
    throw new Error(message)
  }

  return {
    accessToken: body.access_token,
    tokenType: body.token_type,
    expiresIn: body.expires_in,
  }
}

/** Redact secrets from error strings returned to the client. */
export function redactSecrets(message: string): string {
  return message
    .replace(/EAA[A-Za-z0-9]+/g, '[REDACTED_TOKEN]')
    .replace(/client_secret=[^&\s]+/gi, 'client_secret=[REDACTED]')
    .replace(/access_token=[^&\s]+/gi, 'access_token=[REDACTED]')
}
