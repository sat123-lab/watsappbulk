import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import type { SendTimeParams } from '@/lib/whatsapp/template-send-builder'
import type { MessageTemplate } from '@/types'
import {
  sanitizePhoneForMeta,
  isValidE164,
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils'

export interface BroadcastSendRecipient {
  phone: string
  params?: string[]
  messageParams?: SendTimeParams
}

export interface BroadcastSendResult {
  phone: string
  status: 'sent' | 'failed'
  whatsapp_message_id?: string
  error?: string
}

/**
 * Send template messages to a list of recipients via Meta Cloud API.
 * Shared by POST /api/whatsapp/broadcast and the server-side queue
 * processor so both paths stay in sync on phone sanitization, variant
 * retry, and error handling.
 */
export async function sendBroadcastRecipients(args: {
  phoneNumberId: string
  accessToken: string
  templateName: string
  templateLanguage: string
  templateRow: MessageTemplate | null
  recipients: BroadcastSendRecipient[]
}): Promise<BroadcastSendResult[]> {
  const {
    phoneNumberId,
    accessToken,
    templateName,
    templateLanguage,
    templateRow,
    recipients,
  } = args

  const results: BroadcastSendResult[] = []

  for (const recipient of recipients) {
    const sanitized = sanitizePhoneForMeta(recipient.phone)

    if (!isValidE164(sanitized)) {
      results.push({
        phone: recipient.phone,
        status: 'failed',
        error: 'Invalid phone number format',
      })
      continue
    }

    const variants = phoneVariants(sanitized)
    let sentMessageId: string | null = null
    let lastError: string | null = null

    for (const variant of variants) {
      try {
        const result = await sendTemplateMessage({
          phoneNumberId,
          accessToken,
          to: variant,
          templateName,
          language: templateLanguage || 'en_US',
          template: templateRow ?? undefined,
          messageParams: recipient.messageParams,
          params: recipient.params ?? [],
        })
        sentMessageId = result.messageId
        lastError = null
        break
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error'
        if (!isRecipientNotAllowedError(errorMessage)) {
          lastError = errorMessage
          break
        }
        lastError = errorMessage
      }
    }

    if (sentMessageId) {
      results.push({
        phone: recipient.phone,
        status: 'sent',
        whatsapp_message_id: sentMessageId,
      })
    } else {
      results.push({
        phone: recipient.phone,
        status: 'failed',
        error: lastError || 'Unknown error',
      })
    }
  }

  return results
}
