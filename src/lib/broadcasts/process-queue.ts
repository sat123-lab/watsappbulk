import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveAccountWhatsAppConfig } from '@/lib/whatsapp/get-account-config'
import { isMessageTemplate } from '@/lib/whatsapp/template-row-guard'
import type { BroadcastStatus, Contact, MessageTemplate } from '@/types'
import {
  fetchCustomValueIndex,
  resolveVariables,
  type VariableMapping,
} from '@/lib/broadcasts/resolve-variables'
import { sendBroadcastRecipients } from '@/lib/broadcasts/send-recipients'

const SEND_BATCH_SIZE = 10
const SEND_BATCH_DELAY_MS = 1000
const DEFAULT_MAX_RECIPIENTS = 50

const TERMINAL_STATUSES: BroadcastStatus[] = [
  'paused',
  'cancelled',
  'sent',
  'failed',
  'draft',
]

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export interface ProcessBroadcastOptions {
  maxRecipients?: number
}

export interface ProcessBroadcastResult {
  broadcastId: string
  skipped: boolean
  reason?: string
  processed: number
  sent: number
  failed: number
  complete: boolean
  status?: BroadcastStatus
}

interface RecipientRow {
  id: string
  contact: Contact | null
}

async function getBroadcastStatus(
  supabase: SupabaseClient,
  broadcastId: string,
): Promise<BroadcastStatus | null> {
  const { data } = await supabase
    .from('broadcasts')
    .select('status')
    .eq('id', broadcastId)
    .maybeSingle()
  return (data?.status as BroadcastStatus | undefined) ?? null
}

async function countPendingRecipients(
  supabase: SupabaseClient,
  broadcastId: string,
): Promise<number> {
  const { count } = await supabase
    .from('broadcast_recipients')
    .select('id', { count: 'exact', head: true })
    .eq('broadcast_id', broadcastId)
    .eq('status', 'pending')
  return count ?? 0
}

async function finalizeBroadcastIfDone(
  supabase: SupabaseClient,
  broadcastId: string,
): Promise<BroadcastStatus | null> {
  const pending = await countPendingRecipients(supabase, broadcastId)
  if (pending > 0) return null

  const { data: broadcast } = await supabase
    .from('broadcasts')
    .select('sent_count, status')
    .eq('id', broadcastId)
    .maybeSingle()

  if (!broadcast) return null
  if (broadcast.status === 'paused' || broadcast.status === 'cancelled') {
    return broadcast.status as BroadcastStatus
  }

  const finalStatus: BroadcastStatus =
    (broadcast.sent_count ?? 0) > 0 ? 'sent' : 'failed'

  await supabase
    .from('broadcasts')
    .update({ status: finalStatus })
    .eq('id', broadcastId)

  return finalStatus
}

/**
 * Process up to `maxRecipients` pending rows for a single broadcast.
 * Safe to call from cron (service-role client) or from the control
 * API after a resume/retry/start action.
 */
export async function processBroadcastBatch(
  supabase: SupabaseClient,
  broadcastId: string,
  options?: ProcessBroadcastOptions,
): Promise<ProcessBroadcastResult> {
  const maxRecipients = options?.maxRecipients ?? DEFAULT_MAX_RECIPIENTS

  const { data: broadcast, error: loadError } = await supabase
    .from('broadcasts')
    .select('*')
    .eq('id', broadcastId)
    .maybeSingle()

  if (loadError || !broadcast) {
    return {
      broadcastId,
      skipped: true,
      reason: loadError?.message ?? 'Broadcast not found',
      processed: 0,
      sent: 0,
      failed: 0,
      complete: false,
    }
  }

  const status = broadcast.status as BroadcastStatus

  if (TERMINAL_STATUSES.includes(status)) {
    return {
      broadcastId,
      skipped: true,
      reason: `Status is ${status}`,
      processed: 0,
      sent: 0,
      failed: 0,
      complete: status === 'sent' || status === 'failed',
      status,
    }
  }

  const accountId = broadcast.account_id as string
  const wa = await resolveAccountWhatsAppConfig(supabase, accountId)

  if (!wa.ok) {
    // Soft-connect / temporary disconnect: never mark the broadcast failed.
    // Pause an in-flight send so operators can resume after reconnecting.
    const shouldPause =
      status === 'sending' ||
      (status === 'scheduled' &&
        (wa.reason === 'not_connected' ||
          wa.reason === 'incomplete' ||
          wa.reason === 'not_found' ||
          wa.reason === 'token_missing' ||
          wa.reason === 'token_corrupted'))

    if (shouldPause) {
      await supabase
        .from('broadcasts')
        .update({ status: 'paused' })
        .eq('id', broadcastId)
        .in('status', ['sending', 'scheduled'])
    }
    return {
      broadcastId,
      skipped: true,
      reason: wa.message,
      processed: 0,
      sent: 0,
      failed: 0,
      complete: false,
      status: shouldPause ? 'paused' : status,
    }
  }

  if (status === 'scheduled') {
    const scheduledAt = broadcast.scheduled_at
      ? new Date(broadcast.scheduled_at as string)
      : null
    if (scheduledAt && scheduledAt.getTime() > Date.now()) {
      return {
        broadcastId,
        skipped: true,
        reason: 'Not yet due',
        processed: 0,
        sent: 0,
        failed: 0,
        complete: false,
        status,
      }
    }

    const { error: flipError } = await supabase
      .from('broadcasts')
      .update({ status: 'sending' })
      .eq('id', broadcastId)
      .eq('status', 'scheduled')

    if (flipError) {
      return {
        broadcastId,
        skipped: true,
        reason: flipError.message,
        processed: 0,
        sent: 0,
        failed: 0,
        complete: false,
        status,
      }
    }
  }

  const accessToken = wa.accessToken
  const templateName = broadcast.template_name as string
  const templateLanguage = (broadcast.template_language as string) || 'en_US'
  const variables =
    (broadcast.template_variables as Record<string, VariableMapping> | null) ??
    {}

  const { data: rawTemplateRow } = await supabase
    .from('message_templates')
    .select('*')
    .eq('account_id', accountId)
    .eq('name', templateName)
    .eq('language', templateLanguage)
    .maybeSingle()

  if (rawTemplateRow && !isMessageTemplate(rawTemplateRow)) {
    await supabase
      .from('broadcasts')
      .update({ status: 'failed' })
      .eq('id', broadcastId)
    return {
      broadcastId,
      skipped: true,
      reason: 'Template row is malformed locally',
      processed: 0,
      sent: 0,
      failed: 0,
      complete: true,
      status: 'failed',
    }
  }
  const templateRow = (rawTemplateRow as MessageTemplate | null) ?? null

  const { data: pendingRows, error: recipientsError } = await supabase
    .from('broadcast_recipients')
    .select('id, contact:contacts(*)')
    .eq('broadcast_id', broadcastId)
    .eq('status', 'pending')
    .limit(maxRecipients)

  if (recipientsError) {
    return {
      broadcastId,
      skipped: true,
      reason: recipientsError.message,
      processed: 0,
      sent: 0,
      failed: 0,
      complete: false,
    }
  }

  const recipients: RecipientRow[] = (pendingRows ?? []).map((row) => ({
    id: row.id as string,
    contact: (Array.isArray(row.contact) ? row.contact[0] : row.contact) as Contact | null,
  }))
  if (recipients.length === 0) {
    const finalStatus = await finalizeBroadcastIfDone(supabase, broadcastId)
    return {
      broadcastId,
      skipped: false,
      processed: 0,
      sent: 0,
      failed: 0,
      complete: true,
      status: finalStatus ?? (status as BroadcastStatus),
    }
  }

  const contactIds = recipients
    .map((r) => r.contact?.id)
    .filter((id): id is string => Boolean(id))
  const customValueIndex = await fetchCustomValueIndex(supabase, contactIds)

  let processed = 0
  let sent = 0
  let failed = 0

  for (let i = 0; i < recipients.length; i += SEND_BATCH_SIZE) {
    const currentStatus = await getBroadcastStatus(supabase, broadcastId)
    if (
      currentStatus === 'paused' ||
      currentStatus === 'cancelled'
    ) {
      return {
        broadcastId,
        skipped: false,
        reason: `Stopped: ${currentStatus}`,
        processed,
        sent,
        failed,
        complete: false,
        status: currentStatus,
      }
    }

    const batch = recipients.slice(i, i + SEND_BATCH_SIZE)
    const apiRecipients = batch
      .filter((r) => r.contact?.phone)
      .map((r) => ({
        phone: r.contact!.phone as string,
        params: r.contact
          ? resolveVariables(
              variables,
              r.contact,
              customValueIndex.get(r.contact.id),
            )
          : [],
      }))

    if (apiRecipients.length > 0) {
      const results = await sendBroadcastRecipients({
        phoneNumberId: wa.phoneNumberId,
        accessToken,
        templateName,
        templateLanguage,
        templateRow,
        recipients: apiRecipients,
      })

      const resultsByPhone = new Map(results.map((r) => [r.phone, r]))

      for (const recipient of batch) {
        const phone = recipient.contact?.phone
        const result = phone ? resultsByPhone.get(phone) : undefined

        if (!result) {
          failed++
          processed++
          await supabase
            .from('broadcast_recipients')
            .update({
              status: 'failed',
              error_message: 'No phone number on contact',
            })
            .eq('id', recipient.id)
          continue
        }

        if (result.status === 'sent') {
          sent++
          processed++
          await supabase
            .from('broadcast_recipients')
            .update({
              status: 'sent',
              sent_at: new Date().toISOString(),
              whatsapp_message_id: result.whatsapp_message_id ?? null,
              error_message: null,
            })
            .eq('id', recipient.id)
        } else {
          failed++
          processed++
          await supabase
            .from('broadcast_recipients')
            .update({
              status: 'failed',
              error_message: result.error ?? 'Unknown error',
            })
            .eq('id', recipient.id)
        }
      }
    } else {
      for (const recipient of batch) {
        failed++
        processed++
        await supabase
          .from('broadcast_recipients')
          .update({
            status: 'failed',
            error_message: 'No phone number on contact',
          })
          .eq('id', recipient.id)
      }
    }

    if (i + SEND_BATCH_SIZE < recipients.length) {
      await sleep(SEND_BATCH_DELAY_MS)
    }
  }

  const finalStatus = await finalizeBroadcastIfDone(supabase, broadcastId)
  const pendingLeft = await countPendingRecipients(supabase, broadcastId)

  return {
    broadcastId,
    skipped: false,
    processed,
    sent,
    failed,
    complete: pendingLeft === 0,
    status: finalStatus ?? ((await getBroadcastStatus(supabase, broadcastId)) as BroadcastStatus),
  }
}
