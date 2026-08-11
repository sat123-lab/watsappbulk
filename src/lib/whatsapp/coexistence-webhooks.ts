/**
 * WhatsApp Business App Coexistence webhook handlers.
 * Fields: history, smb_app_state_sync, smb_message_echoes, account_update
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe'

export const COEXISTENCE_WEBHOOK_FIELDS = new Set([
  'history',
  'smb_app_state_sync',
  'smb_message_echoes',
  'account_update',
])

export function isCoexistenceWebhookField(field: string): boolean {
  return COEXISTENCE_WEBHOOK_FIELDS.has(field)
}

type AdminClient = SupabaseClient

interface WebhookMetadata {
  display_phone_number?: string
  phone_number_id?: string
}

interface ConfigRow {
  id: string
  account_id: string
  user_id: string
  phone_number_id: string
  waba_id: string | null
  status: string | null
}

async function lookupConfigByPhoneNumberId(
  db: AdminClient,
  phoneNumberId: string,
): Promise<ConfigRow | null> {
  const { data, error } = await db
    .from('whatsapp_config')
    .select('id, account_id, user_id, phone_number_id, waba_id, status')
    .eq('phone_number_id', phoneNumberId)

  if (error) {
    console.error('[coexistence] config lookup failed', phoneNumberId, error)
    return null
  }
  if (!data || data.length === 0) {
    console.error('[coexistence] no config for phone_number_id', phoneNumberId)
    return null
  }
  if (data.length > 1) {
    console.error(
      `[coexistence] multiple configs (${data.length}) for phone_number_id`,
      phoneNumberId,
    )
    return null
  }
  return data[0] as ConfigRow
}

async function lookupConfigByWabaId(
  db: AdminClient,
  wabaId: string,
): Promise<ConfigRow | null> {
  const { data, error } = await db
    .from('whatsapp_config')
    .select('id, account_id, user_id, phone_number_id, waba_id, status')
    .eq('waba_id', wabaId)
    .maybeSingle()

  if (error) {
    console.error('[coexistence] WABA config lookup failed', wabaId, error)
    return null
  }
  return (data as ConfigRow | null) ?? null
}

async function findOrCreateContact(
  db: AdminClient,
  accountId: string,
  ownerUserId: string,
  phone: string,
  name: string,
): Promise<{ id: string; phone: string } | null> {
  const normalized = normalizePhone(phone)
  if (!normalized) return null

  const existing = await findExistingContact(db, accountId, phone)
  if (existing) {
    if (name && (!existing.name || existing.name === existing.phone)) {
      await db.from('contacts').update({ name }).eq('id', existing.id)
    }
    return { id: existing.id, phone: existing.phone }
  }

  const { data, error } = await db
    .from('contacts')
    .insert({
      account_id: accountId,
      user_id: ownerUserId,
      phone: normalized,
      name: name || normalized,
    })
    .select('id, phone')
    .single()

  if (error) {
    if (isUniqueViolation(error)) {
      const raced = await findExistingContact(db, accountId, phone)
      if (raced) return { id: raced.id, phone: raced.phone }
    }
    console.error('[coexistence] contact insert failed', error)
    return null
  }
  return data
}

async function findOrCreateConversation(
  db: AdminClient,
  accountId: string,
  ownerUserId: string,
  contactId: string,
): Promise<{ id: string; unread_count: number | null } | null> {
  const { data: existing } = await db
    .from('conversations')
    .select('id, unread_count')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .maybeSingle()

  if (existing) return existing

  const { data, error } = await db
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: ownerUserId,
      contact_id: contactId,
      status: 'open',
      unread_count: 0,
    })
    .select('id, unread_count')
    .single()

  if (error) {
    console.error('[coexistence] conversation insert failed', error)
    return null
  }
  return data
}

function mapContentType(type: string | undefined): string {
  const ALLOWED = new Set([
    'text',
    'image',
    'document',
    'audio',
    'video',
    'location',
    'template',
    'interactive',
  ])
  if (!type) return 'text'
  if (ALLOWED.has(type)) return type
  if (type === 'sticker') return 'image'
  if (type === 'media_placeholder') return 'image'
  return 'text'
}

function extractTextContent(
  msg: Record<string, unknown>,
): string | null {
  const type = typeof msg.type === 'string' ? msg.type : ''
  if (type === 'text') {
    const text = msg.text as { body?: string } | undefined
    return text?.body ?? null
  }
  if (type === 'image' || type === 'video' || type === 'document') {
    const media = msg[type] as { caption?: string; filename?: string } | undefined
    return media?.caption || media?.filename || `[${type}]`
  }
  if (type === 'audio' || type === 'sticker') return `[${type}]`
  if (type === 'location') {
    const loc = msg.location as
      | { name?: string; address?: string; latitude?: number; longitude?: number }
      | undefined
    if (!loc) return '[location]'
    return (
      [loc.name, loc.address, `${loc.latitude},${loc.longitude}`]
        .filter(Boolean)
        .join(' - ') || '[location]'
    )
  }
  if (type === 'media_placeholder') return '[media]'
  return type ? `[${type}]` : null
}

function mapHistoryStatus(status: string | undefined): string {
  switch ((status || '').toUpperCase()) {
    case 'READ':
    case 'PLAYED':
      return 'read'
    case 'DELIVERED':
      return 'delivered'
    case 'SENT':
      return 'sent'
    case 'PENDING':
      return 'pending'
    case 'ERROR':
      return 'failed'
    default:
      return 'delivered'
  }
}

/**
 * Upsert a mirrored message (history or Business-app echo). Idempotent on message_id.
 */
async function upsertMirroredMessage(
  db: AdminClient,
  args: {
    accountId: string
    ownerUserId: string
    contactPhone: string
    contactName?: string
    businessDisplayPhone?: string
    message: Record<string, unknown>
    /** When true, message was sent by the business (agent). */
    fromBusiness: boolean
    bumpUnread: boolean
  },
): Promise<void> {
  const metaId = typeof args.message.id === 'string' ? args.message.id : ''
  if (!metaId) return

  const { data: existingMsg } = await db
    .from('messages')
    .select('id')
    .eq('message_id', metaId)
    .maybeSingle()
  if (existingMsg) return

  const contact = await findOrCreateContact(
    db,
    args.accountId,
    args.ownerUserId,
    args.contactPhone,
    args.contactName || args.contactPhone,
  )
  if (!contact) return

  const conversation = await findOrCreateConversation(
    db,
    args.accountId,
    args.ownerUserId,
    contact.id,
  )
  if (!conversation) return

  const type = typeof args.message.type === 'string' ? args.message.type : 'text'
  const contentText = extractTextContent(args.message)
  const tsRaw = args.message.timestamp
  const createdAt =
    typeof tsRaw === 'string' || typeof tsRaw === 'number'
      ? new Date(Number(tsRaw) * 1000).toISOString()
      : new Date().toISOString()

  const historyCtx = args.message.history_context as
    | { status?: string }
    | undefined

  const { error } = await db.from('messages').insert({
    conversation_id: conversation.id,
    sender_type: args.fromBusiness ? 'agent' : 'customer',
    content_type: mapContentType(type),
    content_text: contentText,
    media_url: null,
    message_id: metaId,
    status: args.fromBusiness
      ? mapHistoryStatus(historyCtx?.status)
      : 'delivered',
    created_at: createdAt,
  })

  if (error) {
    if (!isUniqueViolation(error)) {
      console.error('[coexistence] message insert failed', error)
    }
    return
  }

  const patch: Record<string, unknown> = {
    last_message_text: contentText || `[${type}]`,
    last_message_at: createdAt,
    updated_at: new Date().toISOString(),
  }
  if (args.bumpUnread && !args.fromBusiness) {
    patch.unread_count = (conversation.unread_count || 0) + 1
  }
  await db.from('conversations').update(patch).eq('id', conversation.id)
}

export async function handleCoexistenceWebhookChange(
  change: { field: string; value: unknown },
  entryId: string,
  db: AdminClient,
): Promise<void> {
  const value = (change.value ?? {}) as Record<string, unknown>
  const metadata = (value.metadata ?? {}) as WebhookMetadata

  if (change.field === 'account_update') {
    await handleAccountUpdate(value, entryId, db)
    return
  }

  const phoneNumberId = metadata.phone_number_id
  if (!phoneNumberId) {
    console.warn('[coexistence] missing phone_number_id for field', change.field)
    return
  }

  const config = await lookupConfigByPhoneNumberId(db, phoneNumberId)
  if (!config) return

  const businessDisplay =
    metadata.display_phone_number || ''

  if (change.field === 'smb_app_state_sync') {
    await handleStateSync(value, config, db)
    return
  }

  if (change.field === 'smb_message_echoes') {
    await handleMessageEchoes(value, config, businessDisplay, db)
    return
  }

  if (change.field === 'history') {
    await handleHistory(value, config, businessDisplay, db)
  }
}

async function handleAccountUpdate(
  value: Record<string, unknown>,
  wabaId: string,
  db: AdminClient,
): Promise<void> {
  const event = typeof value.event === 'string' ? value.event : ''
  if (
    event !== 'PARTNER_REMOVED' &&
    event !== 'ACCOUNT_OFFBOARDED' &&
    event !== 'ACCOUNT_OFFBOARD'
  ) {
    // Ignore non-disconnect events (ACCOUNT_RECONNECTED, phone changes, etc.)
    return
  }

  const config = await lookupConfigByWabaId(db, wabaId)
  if (!config) {
    console.warn('[coexistence] account_update: no config for WABA', wabaId)
    return
  }

  const reason =
    (value.disconnection_info as { reason?: string } | undefined)?.reason ||
    event

  const { error } = await db
    .from('whatsapp_config')
    .update({
      status: 'disconnected',
      connected_at: null,
      last_registration_error: `Disconnected from Cloud API (${reason}). Reconnect via Connect WhatsApp Business.`,
      updated_at: new Date().toISOString(),
    })
    .eq('id', config.id)

  if (error) {
    console.error('[coexistence] disconnect update failed', error)
  } else {
    console.info('[coexistence] marked disconnected after', event, config.account_id)
  }
}

async function handleStateSync(
  value: Record<string, unknown>,
  config: ConfigRow,
  db: AdminClient,
): Promise<void> {
  const items = Array.isArray(value.state_sync) ? value.state_sync : []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const row = item as {
      type?: string
      action?: string
      contact?: {
        full_name?: string
        first_name?: string
        phone_number?: string
      }
    }
    if (row.type !== 'contact') continue
    const phone = row.contact?.phone_number
    if (!phone) continue

    if (row.action === 'remove') {
      // Soft: do not delete CRM contacts (may have deals/history). Skip.
      continue
    }

    const name =
      row.contact?.full_name ||
      row.contact?.first_name ||
      phone

    await findOrCreateContact(
      db,
      config.account_id,
      config.user_id,
      phone,
      name,
    )
  }
}

async function handleMessageEchoes(
  value: Record<string, unknown>,
  config: ConfigRow,
  businessDisplay: string,
  db: AdminClient,
): Promise<void> {
  const echoes = Array.isArray(value.message_echoes) ? value.message_echoes : []
  for (const echo of echoes) {
    if (!echo || typeof echo !== 'object') continue
    const msg = echo as Record<string, unknown>
    const to = typeof msg.to === 'string' ? msg.to : ''
    if (!to) continue

    await upsertMirroredMessage(db, {
      accountId: config.account_id,
      ownerUserId: config.user_id,
      contactPhone: to,
      businessDisplayPhone: businessDisplay,
      message: msg,
      fromBusiness: true,
      bumpUnread: false,
    })
  }
}

async function handleHistory(
  value: Record<string, unknown>,
  config: ConfigRow,
  businessDisplay: string,
  db: AdminClient,
): Promise<void> {
  const historyBlocks = Array.isArray(value.history) ? value.history : []

  for (const block of historyBlocks) {
    if (!block || typeof block !== 'object') continue
    const hist = block as {
      errors?: Array<{ code?: number; message?: string }>
      threads?: Array<{
        id?: string
        messages?: Array<Record<string, unknown>>
      }>
      metadata?: { phase?: number; chunk_order?: number; progress?: number }
    }

    // History not shared — Meta sends error 2593109
    if (Array.isArray(hist.errors)) {
      const declined = hist.errors.some((e) => e.code === 2593109)
      if (declined) {
        console.info(
          '[coexistence] history sharing declined by business (2593109)',
          config.account_id,
        )
      }
      continue
    }

    const businessDigits = normalizePhone(businessDisplay)
    const threads = Array.isArray(hist.threads) ? hist.threads : []

    for (const thread of threads) {
      const contactPhone = thread.id
      if (!contactPhone) continue
      const messages = Array.isArray(thread.messages) ? thread.messages : []

      for (const message of messages) {
        const from = typeof message.from === 'string' ? message.from : ''
        const fromDigits = normalizePhone(from)
        const fromBusiness =
          Boolean(businessDigits) &&
          Boolean(fromDigits) &&
          (fromDigits === businessDigits ||
            fromDigits.endsWith(businessDigits) ||
            businessDigits.endsWith(fromDigits))

        // Prefer explicit `to` on SMB echoes inside history.
        const to = typeof message.to === 'string' ? message.to : ''
        const peerPhone = fromBusiness
          ? to || contactPhone
          : contactPhone

        await upsertMirroredMessage(db, {
          accountId: config.account_id,
          ownerUserId: config.user_id,
          contactPhone: peerPhone,
          businessDisplayPhone: businessDisplay,
          message,
          fromBusiness,
          // History backfill should not spam unread badges.
          bumpUnread: false,
        })
      }
    }
  }
}
